// Walks through stock, presentations, counting and the camera in the Android app, starting from a copy made by the version before.
import assert from "node:assert/strict";
import { join } from "node:path";
import { migrate, MIGRATIONS } from "@cruzventa/db";
import { NodeSqliteDriver } from "@cruzventa/db/node";
import { adb, apk, button, check, field, folder, install, open, page, pkg, shell, shot, tap, tapSystem, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const sheet = (name) => page.locator("dialog").last().getByRole("button", { name, exact: true });
const item = (name) => page.locator(".sale-row", { hasText: name });
const row = (name) => page.locator(".product-row", { hasText: name });

await check("Android stock check", async () => {
  // Three products and a sale, saved by the version that had no stock
  const file = join(folder, "Anterior.cruzventa");
  const old = new NodeSqliteDriver(file);
  await migrate(old, MIGRATIONS.slice(0, 3));
  const now = new Date().toISOString();
  const add = (sql, ...params) => ({ sql, params });
  await old.batch([
    add(`INSERT INTO local_meta VALUES ('device_id', 'd'), ('pref_backup_at', ?)`, now),
    add(`INSERT INTO business (id, name, phone, address, base_currency, number_format, prices_include_tax, created_at, updated_at, device_id) VALUES ('b', 'Pulpería', '', '', 'NIO', 'comma-dot', 1, ?, ?, 'd')`, now, now),
    ...[["g", "Gaseosa", 2000, "7501055363056"], ["f", "Frijol", 3000, null], ["r", "Recarga", 5000, null]].map(([id, name, price, code]) => add(
      `INSERT INTO products (id, name, name_search, code, cost, price, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, 1000, ?, ?, ?, 'd')`, id, name, name.toLowerCase(), code, price, now, now)),
    add(`INSERT INTO shifts VALUES ('t', 1, ?, ?, 'd')`, now, now),
    add(`INSERT INTO sales (id, number, base_currency, prices_include_tax, total, tax, rounding, shift_id, created_at, updated_at, device_id) VALUES ('s', 1, 'NIO', 1, 2000, 0, 0, 't', ?, ?, 'd')`, now, now),
    add(`INSERT INTO sale_lines (id, sale_id, position, product_id, name, price, quantity, tax_rate, tax, total, created_at, updated_at, device_id) VALUES ('l', 's', 0, 'g', 'Gaseosa', 2000, 1000, 0, 0, 2000, ?, ?, 'd')`, now, now),
    add(`INSERT INTO payments VALUES ('p', 's', 'received', 'cash', 'NIO', 1000000, 2000, 2000, ?, ?, 'd')`, now, now),
    add(`PRAGMA user_version = 0`),
  ]);
  await old.all(`PRAGMA wal_checkpoint(TRUNCATE)`);
  old.close();
  for (const picker of ["com.google.android.documentsui", "com.android.documentsui"]) { try { shell(`pm clear ${picker}`); } catch { /* only one of them exists */ } }
  shell("rm -f /sdcard/Download/*.cruzventa");
  adb("push", file, "/sdcard/Download/Anterior.cruzventa");
  await install(apk);
  await open();
  await tap(button("Ya tengo una copia de mis datos"));
  await tap(button("Buscar un archivo"));
  await tapSystem(/content-desc="Show roots"/);
  await wait(700);
  await tapSystem(/text="Downloads"/);
  await wait(700);
  await tapSystem(/text="Anterior\.cruzventa"/);
  await text("¿Usar esta copia?");
  await tap(button("Usar esta copia"));
  await page.locator(".tile", { hasText: "Gaseosa" }).waitFor();

  // Goods arrive for a product that had no stock
  await tap(button("Inventario"));
  await tap(button("Llegó mercancía"));
  await tap(row("Gaseosa"));
  await text("Este producto todavía no lleva existencias.");
  await field("¿Cuántas hay ahora?").fill("30");
  await tap(sheet("Guardar"));
  await row("Hay 30").waitFor();
  await tap(sheet("Cancelar"));

  // A box, added with a finger
  await tap(button("Productos"));
  await tap(row("Gaseosa"));
  await tap(button("Nueva presentación"));
  await page.locator("dialog").getByLabel("Nombre", { exact: true }).fill("Caja");
  await field("Contiene (Unidad)").fill("24");
  await page.locator("dialog").getByLabel("Precio", { exact: true }).fill("430");
  await shot("a40-presentation");
  await tap(sheet("Agregar"));
  await tap(button("Guardar"));
  await wait(400);

  // Sold by the box, and the app is ended without warning
  await tap(button("Vender"));
  await tap(page.locator(".tile", { hasText: "Gaseosa" }));
  await tap(page.getByRole("button", { name: /^Caja \(24\)/ }));
  await page.locator(".ticket-total b", { hasText: "C$ 430.00" }).waitFor();
  await tap(button("Cobrar"));
  await tap(button("Exacto"));
  await tap(button("Terminar venta"));
  await text("Venta terminada");
  shell(`am force-stop ${pkg}`);
  await wait(1500);
  await open();
  await page.locator(".tile", { hasText: "Hay 6" }).waitFor();
  await shot("a41-sell");

  // Counting
  await tap(button("Inventario"));
  await tap(button("Contar"));
  await tap(page.getByLabel("Incluir productos que todavía no llevan existencias"));
  await tap(button("Empezar a contar"));
  await text("0 de 3 contados");
  await tap(item("Gaseosa"));
  await field("Unidad").fill("4");
  await shot("a42-count");
  await tap(sheet("Guardar y seguir"));
  await text("1 de 3 contados");
  await tap(sheet("Cerrar"));
  await tap(button("Revisar diferencias"));
  await text("Debía haber 6. Contaste 4.");
  await tap(sheet("Terminar conteo"));
  await text("Últimos movimientos");
  await shot("a43-stock");

  // The camera asks for permission, opens, and is let go when its window closes
  await tap(button("Vender"));
  await tap(button("Leer código con la cámara"));
  await tapSystem(/text="While using the app"/);
  await page.getByText(/Pon el código de barras|Agregado: Gaseosa/).waitFor({ timeout: 20_000 });
  await wait(2500);
  await shot("a44-camera");
  const [width, height] = await page.evaluate(() => { const v = document.querySelector("video"); return [v.videoWidth, v.videoHeight]; });
  assert.ok(width >= 480 && height >= 480, `The camera gives ${width} x ${height}`);
  console.log(`Camera: ${width} x ${height}. Message: ${await page.locator(".scan-message").innerText()}`);
  await page.evaluate(() => { window.checkTrack = document.querySelector("video").srcObject.getTracks()[0]; });
  await tap(sheet("Cerrar"));
  assert.equal(await page.evaluate(() => window.checkTrack.readyState), "ended");
  // The photo button still finds the camera app
  await tap(button("Productos"));
  await tap(row("Frijol"));
  await tap(button("Tomar foto"));
  await wait(2500);
  assert.match(shell("dumpsys activity activities | grep -i ResumedActivity"), /camera/i);
  shell("input keyevent 4");
});
