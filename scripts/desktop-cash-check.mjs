// Walks through shifts, counting, copies and restoring in the real Windows program.
import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { app, button, check, checkTouch, close, crash, data, field, launch, page, problems, resize, shot } from "./desktop-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const file = join(data, "Mi copia.cruzventa");
const database = join(data, "data", "cruzventa.db");
const backupFolder = join(data, "data", "backups");
/** Answers the Windows file dialogs. */
const answer = (path) => app.evaluate(({ dialog }, chosen) => {
  dialog.showSaveDialog = async () => ({ canceled: !chosen, filePath: chosen ?? "" });
  dialog.showOpenDialog = async () => ({ canceled: !chosen, filePaths: chosen ? [chosen] : [] });
}, path);
const copies = (reason) => readdirSync(backupFolder).filter((name) => name.includes(`-${reason}-`));
/** This error was caused on purpose; any other still counts. */
function expected(text) {
  const found = problems.findIndex((problem) => problem.includes(text));
  assert.notEqual(found, -1, `Expected this problem: ${text}`);
  problems.splice(found, 1);
}
async function until(condition, what) {
  for (let n = 0; n < 100; n++) { if (condition()) return; await new Promise((done) => setTimeout(done, 100)); }
  assert.fail(`It never happened: ${what}`);
}
async function sellFree(price, received) {
  await button("Vender").click();
  await button("Precio libre").click();
  await field("Precio").fill(price);
  await button("Agregar a la venta").click();
  await button("Cobrar").click();
  await field(/^Recibido/).fill(received);
  await button("Terminar venta").click();
  await text("Venta terminada");
  await page.waitForTimeout(800);
  await button("Nueva venta").click();
}

await check("Cash check", async () => {
  await button("Ya tengo una copia de mis datos").waitFor();
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();

  // A copy is made by itself on the first day
  await until(() => copies("daily").length === 1 && !readdirSync(backupFolder).some((name) => name.endsWith(".partial")), "the daily copy");

  // Opening a shift
  await button("Caja").click();
  await text("No hay un turno abierto");
  await shot("20-cash-empty");
  await button("Abrir turno").click();
  await field("Dinero inicial en Córdoba").fill("1,50,0");
  await button("Abrir turno").last().click();
  await text("Escribe la cantidad así: 12.50");
  await field("Dinero inicial en Córdoba").fill("500");
  await field("Dinero inicial en Dólar").fill("10");
  await button("Abrir turno").last().dblclick();
  await text("Turno n.º 1");
  await sellFree("106", "200");

  // Money in, out and an exchange
  await button("Caja").click();
  await button("Entrada").click();
  await button("Guardar").click();
  await text("Escribe una cantidad mayor que cero.");
  await field("Cantidad").fill("200");
  await button("Guardar").click();
  await text("+C$ 200.00");
  await button("Salida").click();
  await field("Cantidad").fill("30");
  await field("Motivo").selectOption({ label: "Otro" });
  await button("Guardar").click();
  await text("Escribe para qué fue.");
  await field("Nota").fill("Hielo");
  await button("Guardar").click();
  await text("−C$ 30.00");
  await button("Cambiar moneda").click();
  await field("Cantidad").fill("5");
  assert.equal(await field("Entra a la caja en Córdoba").inputValue(), "183.00");
  await field("Entra a la caja en Córdoba").fill("180");
  await shot("21-exchange");
  await button("Guardar").click();
  await text("−US$ 5.00");
  await shot("22-cash-open");

  // A sudden end keeps the shift
  await crash();
  await button("Caja").click();
  await text("−US$ 5.00");

  // Counting: nothing shows what should be there. 500 + 106 + 200 - 30 + 180 = 956
  await button("Hacer corte").click();
  await text("Contar la caja");
  for (let n = 0; n < 9; n++) await button("Agregar uno de C$ 100.00").click({ delay: 0 });
  await field("C$ 50.00: ¿cuántos hay?").fill("1");
  await field("C$ 5.00: ¿cuántos hay?").fill("x");
  await button("Terminar corte").click();
  await text("Revisa las cantidades");
  await button("Cerrar").click();
  await field("C$ 5.00: ¿cuántos hay?").fill("1");
  await field("Otras monedas o billetes").first().fill("0.50");
  await field("US$ 5.00: ¿cuántos hay?").fill("1");
  await text("C$ 955.50");
  assert.equal(await page.getByText("956").count(), 0, "The expected amount must stay hidden");
  await shot("23-count");
  await checkTouch();
  await resize(420, 800);
  await shot("24-count-narrow");
  await resize(1280, 800);
  await button("Vender").click();
  await button("Seguir editando").click();
  await button("Terminar corte").click();
  await text("Contaste C$ 955.50 · US$ 5.00.");
  await button("Sí, terminar").dblclick();
  await text("Corte terminado");
  await text("Faltan C$ 0.50");
  await page.locator(".report-difference", { hasText: "Cuadra" }).waitFor();
  await page.locator(".detail-row", { hasText: "Debía haber" }).first().getByText("C$ 956.00").waitFor();
  await shot("25-report");
  await button("Cerrar").click();
  await page.locator(".sale-row", { hasText: "Faltan C$ 0.50" }).waitFor();
  await until(() => copies("shift").length === 1 && !readdirSync(backupFolder).some((name) => name.endsWith(".partial")), "the copy after closing");

  // The next shift can start with what was counted
  await button("Abrir turno").click();
  await button("Usar lo contado en el último corte: C$ 955.50 · US$ 5.00").click();
  await button("Abrir turno").last().click();
  await text("Turno n.º 2");
  await shot("26-cash-history");

  // A copy outside this device
  await button("Ajustes").click();
  await text("Todavía no has guardado ninguna copia");
  await answer(null);
  await button("Guardar una copia").click();
  await page.waitForTimeout(300);
  await answer(join(data, "missing", "x.cruzventa"));
  await button("Guardar una copia").click();
  await text("No se pudo guardar la copia.");
  expected("ENOENT");
  await button("Cerrar").click();
  await answer(file);
  await button("Guardar una copia").click();
  await text("Copia guardada y comprobada");
  await text("Última copia fuera de este equipo");
  assert.ok(existsSync(file));
  await button("Recuperar datos").scrollIntoViewIfNeeded();
  await shot("27-backup");

  // Other files are refused; the good one brings everything back
  await sellFree("50", "50");
  await button("Ajustes").click();
  await button("Recuperar datos").click();
  const other = join(data, "nota.txt");
  writeFileSync(other, "hola");
  await answer(other);
  await button("Buscar un archivo").click();
  await text("Ese archivo no es una copia de CruzVenta");
  await shot("28-restore");
  await answer(file);
  await button("Buscar un archivo").click();
  await text("¿Usar esta copia?");
  await page.locator(".detail-row", { hasText: "Ventas" }).getByText("1", { exact: true }).waitFor();
  await shot("29-restore-confirm");
  await button("Usar esta copia").click();
  await button("Vender").waitFor();
  await page.locator(".ticket-total").waitFor();
  await button("Ventas").click();
  await text("1 venta");
  await button("Caja").click();
  await text("Turno n.º 2");
  assert.equal(copies("before-restore").length, 1);

  // A shift of another day, and days without a copy outside
  await close();
  const db = new DatabaseSync(database);
  db.exec("DROP TRIGGER shifts_no_update; DROP TRIGGER sales_no_update; UPDATE shifts SET created_at = '2026-01-02T15:00:00.000Z' WHERE number = 2; UPDATE sales SET created_at = '2026-01-01T15:00:00.000Z'; DELETE FROM local_meta WHERE key = 'pref_copied_at'");
  db.close();
  await launch();
  await text("Este turno sigue abierto desde 2 ene 2026");
  await shot("30-forgotten");
  await button("Ir a Caja").click();
  await text(/Llevas \d+ días sin guardar una copia/);
  await resize(420, 800);
  await shot("31-cash-narrow");
  await resize(1280, 800);

  // Damaged data: the program opens and offers the copies
  await close();
  writeFileSync(database, "damaged");
  for (const suffix of ["-wal", "-shm"]) if (existsSync(database + suffix)) writeFileSync(database + suffix, "");
  await launch();
  await text("No se pudieron abrir los datos");
  await shot("32-damaged");
  expected("The database is not open");
  await button("Recuperar datos").click();
  await page.locator(".sale-row", { hasText: "Al terminar un corte" }).click();
  await button("Usar esta copia").click();
  await page.locator(".ticket-total").waitFor();
  await button("Caja").click();
  await page.locator(".sale-row", { hasText: "Faltan C$ 0.50" }).waitFor();
});
