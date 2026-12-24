// Walks through the Android app: catalog, selling, back button and sudden stops.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { adb, apk, back, button, check, field, folder, install, open, page, pkg, row, shell, shot, tap, wait } from "./android-app.mjs";

await check("Android check", async () => {
  await install(process.env.CRUZVENTA_OLD_APK ?? apk);
  await open();
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  await page.getByText("Todavía no hay productos").waitFor();
  const oldApk = process.env.CRUZVENTA_OLD_APK;
  if (oldApk) {
    // An app of the previous stage, updated in place: it copies its data first and keeps it.
    adb("install", "-r", apk);
    await wait(1000);
    await open();
    await page.getByText("Todavía no hay productos").waitFor();
    assert.match(shell(`run-as ${pkg} ls databases`), /cruzventa-before-v\d+-from-v\d+-/);
  }

  await button("Ajustes").click();
  await button("Agregar").click();
  await field("Nombre del impuesto").fill("IVA");
  await field("Porcentaje").fill("15");
  await button("Guardar").last().click();
  await page.getByText("IVA, 15%").waitFor();
  await button("Productos").click();
  await button("Organizar").click();
  await button("Nueva categoría").click();
  await field("Nombre de la categoría").fill("Granos");
  await button("Guardar").click();
  await button("Cerrar").click();

  await button("Nuevo producto").click();
  await field("Nombre").fill("Azúcar, 1 lb");
  await field("Costo (opcional)").fill("13.5");
  await field("Precio").fill("17");
  await field("Categoría").selectOption({ label: "Granos" });
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 1600; c.height = 1000;
    const x = c.getContext("2d"); x.fillStyle = "#12659a"; x.fillRect(0, 0, 1600, 1000);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.locator('input[type="file"]').first().setInputFiles({ name: "p.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.locator(".photo.big img").waitFor();
  await button("Guardar").click();
  await row("Azúcar").locator("img").waitFor();
  await row("Azúcar").getByText("Ganas C$ 3.50").waitFor();
  await field("Buscar por nombre o código").fill("azuc");
  await page.getByText("1 producto", { exact: true }).waitFor();

  // Back button: asks before losing changes, then closes the form
  await row("Azúcar").click();
  await field("Precio").fill("18");
  await shot("a2-tablet");
  await back();
  if (!(await button("Seguir editando").isVisible())) await back(); // The first press may only hide the keyboard.
  await button("Seguir editando").waitFor();
  await back();
  assert.equal(Number(await field("Precio").inputValue()), 18);
  await button("Guardar").click();
  await row("Azúcar").getByText("C$ 18.00").waitFor();

  // The database: a failed save leaves nothing behind
  const db = (method, options) => page.evaluate(
    ([m, o]) => window.Capacitor.Plugins.CapacitorSQLite[m]({ database: "cruzventa", readonly: false, ...o }).then((r) => r ?? {}, (e) => ({ error: String(e) })), [method, options]);
  const failed = await db("executeSet", { transaction: true, set: [
    { statement: "INSERT INTO local_meta (key, value) VALUES (?, ?)", values: ["half", "x"] },
    { statement: "INSERT INTO products (id) VALUES (?)", values: ["broken"] },
  ] });
  assert.ok(failed.error, "A broken save must fail");
  const query = async (statement) => (await db("query", { statement, values: [] })).values;
  assert.equal((await query("SELECT COUNT(*) AS n FROM local_meta WHERE key = 'half'"))[0].n, 0);
  assert.deepEqual(await query("PRAGMA foreign_keys"), [{ foreign_keys: 1 }]);
  assert.deepEqual(await query("PRAGMA synchronous"), [{ synchronous: 2 }]);

  await button("Ajustes").click();
  await button("Oscuro").click();
  await shot("a3-tablet-dark");
  await button("Claro").click();

  // Everything survives a sudden stop
  await button("Productos").click();
  await button("Nuevo producto").click();
  await field("Nombre").fill("Pan dulce");
  await field("Precio").fill("12");
  await button("Guardar").click();
  await row("Pan dulce").waitFor();

  // Selling: quick taps, two open sales, and change in the other currency
  const tile = (name) => page.locator(".tile", { hasText: name });
  const total = (text) => page.locator(".ticket-total b", { hasText: text }).waitFor();
  await button("Vender").click();
  for (let n = 0; n < 5; n++) await tap(tile("Azúcar"));
  await tap(tile("Pan dulce"));
  await total("C$ 102.00");
  await tap(button("Quitar uno: Azúcar, 1 lb"));
  await total("C$ 84.00");
  await shot("a6-sell");
  await tap(button("Abrir otra venta"));
  await tap(button("Precio libre"));
  await field("Precio").fill("7.5");
  await tap(button("Agregar a la venta"));
  await total("C$ 7.50");
  await tap(button("Venta 1"));
  await tap(button("Cobrar"));
  await page.getByText("Para cobrar, primero abre un turno.").waitFor();
  await tap(button("Abrir turno"));
  await tap(button("Dólar").first());
  await tap(button("Sumar US$ 5.00"));
  await page.locator(".change-box b", { hasText: "C$ 99.00" }).waitFor();
  await shot("a7-pay");
  await tap(button("Terminar venta"));
  await page.getByText("Venta n.º 1. Total: C$ 84.00. Recibido: US$ 5.00.").waitFor();
  await wait(800);
  await tap(button("Nueva venta"));
  await tap(button("Venta 2"));
  await total("C$ 7.50");
  const refused = await db("executeSet", { transaction: true, set: [{ statement: "UPDATE sales SET total = 1", values: [] }] });
  assert.ok(refused.error, "A finished sale must not change");
  shell(`am force-stop ${pkg}`);
  for (const suffix of ["", "-wal", "-journal"]) {
    try { writeFileSync(join(folder, `copy.db${suffix}`), adb("exec-out", "run-as", pkg, "cat", `databases/cruzventaSQLite.db${suffix}`)); } catch { /* not every mode has these files */ }
  }
  const copy = new DatabaseSync(join(folder, "copy.db"));
  assert.equal(copy.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.deepEqual(copy.prepare("SELECT name, price FROM products ORDER BY name").all().map((r) => ({ ...r })),
    [{ name: "Azúcar, 1 lb", price: 1800 }, { name: "Pan dulce", price: 1200 }]);
  assert.deepEqual({ ...copy.prepare("SELECT number, total, rounding FROM sales").get() }, { number: 1, total: 8400, rounding: 0 });
  assert.deepEqual(copy.prepare("SELECT kind, currency, amount FROM payments ORDER BY kind DESC").all().map((r) => ({ ...r })),
    [{ kind: "received", currency: "USD", amount: 500 }, { kind: "change", currency: "NIO", amount: 9900 }]);
  copy.close();
  await wait(800);
  await open();
  await total("C$ 7.50");
  await tap(button("Ventas"));
  await page.getByText("1 venta", { exact: true }).waitFor();
  await tap(button("Productos"));
  await page.getByText("2 productos").waitFor();
  await row("Azúcar").locator("img").waitFor();

  // Phone size, with the keyboard open over a low field
  shell("settings put system user_rotation 0; wm size reset; wm density reset");
  await wait(1500);
  await row("Pan dulce").click();
  await field("Código (opcional)").click();
  await wait(1200);
  await shot("a4-phone-keyboard");
  await back();
  await shot("a5-phone");
  await back();
  await tap(button("Vender"));
  await shot("a8-phone-sell");
  await tap(page.locator(".ticket-bar"));
  await tap(button("Cobrar"));
  await shot("a9-phone-pay");
});
