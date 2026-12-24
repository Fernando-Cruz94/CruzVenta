// Walks through shifts and copies in the Android app, and takes copies from Windows to Android and back.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Store } from "@cruzventa/db";
import { NodeSqliteDriver } from "@cruzventa/db/node";
import { NodeBackups } from "@cruzventa/db/node-backups";
import { adb, apk, back, button, check, field, folder, install, open, page, pkg, problems, shell, shot, tap, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const worker = new URL("../packages/db/src/backup-worker.ts", import.meta.url);
const databases = () => shell(`run-as ${pkg} ls databases`);
async function until(condition, what) {
  for (let n = 0; n < 60; n++) { if (await condition()) return; await wait(250); }
  assert.fail(`It never happened: ${what}`);
}
/** Taps something of Android itself, outside the app. */
async function tapSystem(pattern) {
  let screen = "";
  for (let n = 0; n < 15; n++) {
    try {
      shell("uiautomator dump /sdcard/ui.xml");
      screen = shell("cat /sdcard/ui.xml");
    } catch { screen = ""; }
    for (const [node] of screen.matchAll(/<node [^>]*>/g)) {
      if (!pattern.test(node) || !/enabled="true"/.test(node)) continue;
      const [, x1, y1, x2, y2] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node).map(Number);
      shell(`input tap ${(x1 + x2) >> 1} ${(y1 + y2) >> 1}`);
      return;
    }
    await wait(400);
  }
  assert.fail(`Not on screen: ${pattern}`);
}
const everything = async (driver) => {
  const tables = await driver.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'android_metadata' ORDER BY name");
  return Object.fromEntries(await Promise.all(tables.map(async ({ name }) => [name, await driver.all(`SELECT * FROM ${name} ORDER BY rowid`)])));
};

await check("Android cash check", async () => {
  // A shop that worked on Windows, with a photo, sales and a closed shift
  const source = new NodeSqliteDriver(join(folder, "windows", "cruzventa.db"));
  const shop = await Store.open(source);
  await shop.saveBusiness({ name: "Pulpería Ñandú", phone: "", address: "", baseCurrency: "NIO", secondCurrency: "USD", exchangeRate: 36_600_000,
    numberFormat: "comma-dot", pricesIncludeTax: true, cashRounding: 0 });
  const photo = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="navy"/></svg>').toString("base64")}`;
  const rice = await shop.saveProduct({ name: "Arroz, 1 lb", code: "7501", categoryId: null, taxId: null, cost: 1700, price: 2200 }, undefined, photo);
  const sell = async (received) => {
    const id = crypto.randomUUID();
    await shop.sales.saveOpen({ id, slot: 1, lines: [{ id: crypto.randomUUID(), productId: rice.id, name: "", price: 0, taxId: null, quantity: 1000 }] });
    await shop.sales.complete(id, { currency: "USD", received, changeCurrency: "NIO" }, 2200);
  };
  const shift = await shop.cash.open(crypto.randomUUID(), [{ currency: "NIO", amount: 50_000 }, { currency: "USD", amount: 0 }]);
  for (let n = 0; n < 5; n++) await sell(100 + n * 100);
  await shop.cash.close(shift.id, [{ currency: "NIO", pieces: [{ value: 10_000, quantity: 5 }], other: 0 }, { currency: "USD", pieces: [], other: 1500 }], "De Windows");
  await shop.setPreference("backup_at", new Date().toISOString());
  const windows = new NodeBackups(join(folder, "windows", "cruzventa.db"), worker);
  const fromWindows = join(folder, "DeWindows.cruzventa");
  await windows.export(fromWindows);
  const original = await everything(source);
  source.close();
  shell("rm -f /sdcard/Download/*.cruzventa /sdcard/Download/nota.txt");
  // The file picker of the emulator forgets its last folder, so every run starts the same.
  for (const picker of ["com.google.android.documentsui", "com.android.documentsui"]) { try { shell(`pm clear ${picker}`); } catch { /* only one of them exists */ } }
  adb("push", fromWindows, "/sdcard/Download/DeWindows.cruzventa");
  writeFileSync(join(folder, "nota.txt"), "hola");
  adb("push", join(folder, "nota.txt"), "/sdcard/Download/nota.txt");

  // A new device brings the shop back from the file
  await install(apk);
  await open();
  await tap(button("Ya tengo una copia de mis datos"));
  await tap(button("Buscar un archivo"));
  await wait(1500);
  await tapSystem(/content-desc="Show roots"/);
  await wait(700);
  await tapSystem(/text="Downloads"/);
  await wait(700);
  await shot("a20-picker");
  await tapSystem(/text="nota\.txt"/);
  await text("Ese archivo no es una copia de CruzVenta");
  await tap(button("Buscar un archivo"));
  await tapSystem(/text="DeWindows\.cruzventa"/);
  await text("¿Usar esta copia?");
  await page.locator(".detail-row", { hasText: "Ventas" }).getByText("5", { exact: true }).waitFor();
  await shot("a21-restore");
  await tap(button("Usar esta copia"));
  await page.locator(".tile", { hasText: "Arroz" }).locator("img").waitFor();
  await tap(button("Caja"));
  await page.locator(".sale-row", { hasText: "Turno n.º 1" }).waitFor();
  await until(() => /cruzventa-daily-/.test(databases()), "the daily copy");

  // A shift here: C$ 100 + 22 - 10 = 112
  await tap(button("Abrir turno"));
  await field("Dinero inicial en Córdoba").fill("100");
  await tap(button("Abrir turno").last());
  await text("Turno n.º 2");
  await tap(button("Vender"));
  await tap(page.locator(".tile", { hasText: "Arroz" }));
  await tap(button("Cobrar"));
  await tap(button("Exacto"));
  await tap(button("Terminar venta"));
  await text("Venta n.º 6.");
  await wait(800);
  await tap(button("Nueva venta"));
  await tap(button("Caja"));
  await tap(button("Salida"));
  await field("Cantidad").fill("10");
  await tap(button("Guardar"));
  await text("−C$ 10.00");
  await shot("a22-cash");

  // A sudden stop keeps the shift; then it is counted with the finger
  shell(`am force-stop ${pkg}`);
  await wait(600);
  await open();
  await tap(button("Caja"));
  await text("−C$ 10.00");
  await tap(button("Hacer corte"));
  await tap(button("Agregar uno de C$ 100.00"));
  await tap(button("Agregar uno de C$ 10.00"));
  await tap(button("Agregar uno de C$ 1.00"));
  await tap(button("Agregar uno de C$ 1.00"));
  await shot("a23-count");
  await back();
  await tap(button("Seguir editando"));
  await tap(button("Terminar corte"));
  await tap(button("Sí, terminar"));
  await text("Corte terminado");
  assert.equal(await page.locator(".report-difference", { hasText: "Cuadra" }).count(), 2);
  await shot("a24-report");
  await tap(button("Cerrar"));
  await until(() => /cruzventa-shift-/.test(databases()), "the copy after closing");

  // The copy made on Android opens on Windows, whole
  await tap(button("Ajustes"));
  await tap(button("Guardar una copia"));
  await wait(1500);
  await shot("a25-save");
  await tapSystem(/text="(Save|SAVE|Guardar|GUARDAR)"/);
  await text("Copia guardada y comprobada");
  const name = shell("ls /sdcard/Download").split("\n").map((line) => line.trim()).find((line) => /^CruzVenta Pulpería Ñandú .*\.cruzventa$/.test(line));
  assert.ok(name, "The copy must have the name of the shop");
  const fromAndroid = join(folder, "DeAndroid.cruzventa");
  shell(`cp '/sdcard/Download/${name}' /sdcard/Download/salida.cruzventa`);
  adb("pull", "/sdcard/Download/salida.cruzventa", fromAndroid);
  const otherPath = join(folder, "other", "cruzventa.db");
  const other = new NodeBackups(otherPath, worker);
  const prepared = await other.prepare({ path: fromAndroid });
  assert.equal(prepared.status, "ready");
  assert.equal(prepared.summary.sales, 6);
  other.replace({ healthy: true });
  const restored = new NodeSqliteDriver(otherPath);
  const final = await everything(restored);
  for (const [table, rows] of Object.entries(original)) {
    if (!["local_meta", "sqlite_sequence", "open_sales", "open_sale_lines"].includes(table)) assert.deepEqual(final[table].slice(0, rows.length), rows, table);
  }
  const reopened = await Store.open(restored);
  assert.equal(await reopened.getPhoto(rice.id), photo);
  assert.deepEqual((await reopened.cash.listClosed(1))[0].differences.map((d) => d.amount), [0, 0]);
  restored.close();

  // Damaged data: the app still opens and goes back to its own copy
  shell(`am force-stop ${pkg}`);
  shell(`run-as ${pkg} sh -c 'echo damaged > databases/cruzventaSQLite.db; rm -f databases/cruzventaSQLite.db-wal databases/cruzventaSQLite.db-journal databases/cruzventaSQLite.db-shm'`);
  await wait(600);
  await open();
  await text("No se pudieron abrir los datos");
  await shot("a26-damaged");
  // This error was caused on purpose; any other still counts.
  assert.match(problems.splice(problems.findIndex((problem) => problem.includes("not a database")), 1)[0], /not a database/);
  await tap(button("Recuperar datos"));
  await tap(page.locator(".sale-row", { hasText: "Al terminar un corte" }));
  await tap(button("Usar esta copia"));
  await page.locator(".tile", { hasText: "Arroz" }).waitFor();
  await tap(button("Caja"));
  await page.locator(".sale-row", { hasText: "Turno n.º 2" }).waitFor();

  assert.match(databases(), /cruzventa-before-restore-/, "The damaged file is kept apart");

  shell("settings put system user_rotation 0; wm size reset; wm density reset");
  await wait(1200);
  await shot("a27-phone-cash");
  shell("rm -f /sdcard/Download/*.cruzventa /sdcard/Download/nota.txt");
});
