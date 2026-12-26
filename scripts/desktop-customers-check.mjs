// Customers, notes on the sale, taking data out to Excel and bringing products in, with and without PIN, in the Windows program.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readSpreadsheet, writeSpreadsheet } from "../packages/core/src/index.ts";
import * as program from "./desktop-app.mjs";
const { button, check, checkTouch, crash, data, field, resize, shot } = program;
const page = new Proxy({}, { get: (_, key) => (typeof program.page[key] === "function" ? program.page[key].bind(program.page) : program.page[key]) });

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const inField = (name) => dialog().getByLabel(name, { exact: true });
const closed = () => page.locator("dialog").waitFor({ state: "detached" });
const pin = async (digits) => { await page.locator(".pin").last().waitFor(); await page.keyboard.type(digits); await page.keyboard.press("Enter"); };
const enter = async (name, digits) => { await page.locator(".who:visible").click(); await button(name).click(); await pin(digits); await page.locator(".lock").waitFor({ state: "detached" }); };
const row = (name) => page.locator(".sale-row", { hasText: name }).first();
const read = (sql) => {
  const db = new DatabaseSync(join(data, "data", "cruzventa.db"), { readOnly: true });
  try { return db.prepare(sql).all().map((one) => ({ ...one })); } finally { db.close(); }
};
const target = join(data, "out.xlsx");
/** Every sheet of a file as rows of plain texts. */
async function sheets(path) {
  const all = [];
  await readSpreadsheet(new Uint8Array(readFileSync(path)), (rows) => { all.push(rows.map((one) => one.cells.map((cell) => cell?.text ?? null))); return null; });
  return all;
}
const choose = async (file) => { await page.locator('input[type="file"]').setInputFiles(file); };
async function charge() {
  await button("Cobrar").click();
  await button("Exacto").click();
  await button("Terminar venta").click();
  await text("Venta terminada");
}
async function next() { await page.waitForTimeout(750); await button("Nueva venta").click(); await closed(); }

await check("Customers check", async () => {
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  await program.app.evaluate(({ dialog: native }, path) => { native.showSaveDialog = async (_window, options) => { globalThis.suggested = options.defaultPath; return { canceled: false, filePath: path }; }; }, target);

  // The template, filled in, brings the first products
  await button("Productos").click();
  await button("Importar desde Excel").click();
  await text("Guarda la plantilla");
  await shot("130-excel");
  await checkTouch();
  await button("Guardar plantilla").click();
  await text("Archivo guardado");
  const [titles, ...none] = (await sheets(target))[0];
  assert.deepEqual(titles, ["Nombre", "Código", "Categoría", "Precio", "Costo", "Impuesto", "Unidad", "Existencias", "Mínimo"]);
  assert.deepEqual(none, []);
  await choose(target);
  await text("El archivo no tiene productos.");
  const fill = async (rows, columns = titles) => {
    const path = join(data, "in.xlsx");
    writeFileSync(path, await writeSpreadsheet([{ name: "Hoja1", columns: columns.map((title) => ({ title, width: 12 })), rows }]));
    return path;
  };
  const amount = (value, decimals = 2) => ({ value, decimals });
  await choose({ name: "lista.xlsx", mimeType: "", buffer: Buffer.from("Nombre;Precio") });
  await text("Ese archivo no es de Excel.");
  await choose(await fill([["a", "b"]], ["Fecha", "Total"]));
  await text("No encontré los títulos");
  const products = [
    ["Cola 600 ml", "7501234567890", "Bebidas", amount(1500), amount(1000), null, null, amount(24, 0), amount(6, 0)], ["Queso seco", null, "Lácteos", "90.00", amount(7000), null, "Libra", amount(25, 1)],
    ["Bolsa", null, null, "1,5"], [null, "55", null, amount(100)], ["Cola 600 ml", null, null, amount(1600)], ["Café", "0075", "Bebidas", amount(4500), null, "IVA"],
  ];
  await choose(await fill(products));
  await text("Fila 4");
  await text("El precio no está claro: 1,5");
  await text("Es el mismo producto de la fila 2.");
  await text("Ese impuesto no está en Ajustes: IVA");
  await text("Bebidas, Lácteos");
  await shot("131-preview");
  await resize(390, 760);
  await shot("132-preview-phone");
  await resize(1280, 800);
  assert.equal(read("SELECT COUNT(*) AS n FROM products")[0].n, 0);
  await inDialog("Guardar 2 productos").click();
  await page.locator(".product-row", { hasText: "Queso seco" }).waitFor();
  assert.deepEqual(read("SELECT p.name, p.price, p.unit, (SELECT SUM(quantity) FROM stock_movements m WHERE m.product_id = p.id) AS stock FROM products p ORDER BY p.name"),
    [{ name: "Cola 600 ml", price: 1500, unit: "unit", stock: 24000 }, { name: "Queso seco", price: 9000, unit: "lb", stock: 2500 }]);

  // A customer and a note while selling. They are still there after the power goes out
  await button("Vender").click();
  await button("Cliente y nota").click();
  await shot("133-info");
  await dialog().getByLabel(/^Cliente/).fill("8888-1234");
  await text("Nadie con ese nombre o teléfono.");
  await inDialog("Nuevo cliente").click();
  assert.equal(await dialog().getByLabel(/^Teléfono/).inputValue(), "8888-1234");
  await inDialog("Guardar").click();
  await text("Escribe un nombre");
  await inField("Nombre").fill("María Núñez");
  await inDialog("Guardar").click();
  await dialog().getByText("María Núñez").waitFor();
  await dialog().getByLabel(/^Nota/).fill("Recoge su hijo a las 5");
  await shot("134-info-full");
  await inDialog("Guardar").click();
  await closed();
  await page.locator(".tabs", { hasText: "María Núñez" }).waitFor();
  await page.locator(".tile", { hasText: "Cola 600" }).click();
  await page.locator(".tile", { hasText: "Cola 600" }).click();
  await shot("135-sell");
  await resize(1280, 640);
  await shot("136-sell-short");
  await resize(1280, 800);
  await page.waitForTimeout(300);
  await crash();
  await page.locator(".sale-info", { hasText: "Recoge su hijo a las 5" }).waitFor();
  await button("Cobrar").click();
  await field("Dinero inicial en Córdoba").fill("100");
  await dialog().getByRole("button", { name: "Abrir turno" }).click();
  await button("Exacto").click();
  await button("Terminar venta").click();
  await button("Ver ticket").click();
  const ticket = await page.locator(".ticket-paper img").getAttribute("alt");
  assert.match(ticket, /Cliente: María Núñez/);
  assert.doesNotMatch(ticket, /Recoge/);
  await shot("137-ticket");
  await inDialog("Cerrar").click();
  await next();
  await button("Cliente y nota").waitFor();
  // The next one, by phone and with Enter, without a note
  await button("Cliente y nota").click();
  await dialog().getByLabel(/^Cliente/).fill("88881");
  await dialog().locator(".choices .button", { hasText: "María Núñez" }).waitFor();
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await dialog().locator(".list-row", { hasText: "María Núñez" }).waitFor();
  await inDialog("Guardar").click();
  await closed();
  await page.locator(".tile", { hasText: "Queso" }).click();
  await charge();
  await next();
  await page.locator(".tile", { hasText: "Cola 600" }).click();
  await charge();
  await next();

  // Her history, and a return seen from it
  await button("Inicio").click();
  await shot("138-home");
  await button("Clientes").click();
  await row("María Núñez").click();
  await page.locator(".amount-box", { hasText: "C$ 120.00" }).waitFor();
  await text("2 compras");
  await shot("139-customer");
  await dialog().locator(".sale-row", { hasText: "C$ 90.00" }).click();
  await inDialog("Cancelar venta").click();
  await dialog().getByRole("button", { name: /^Cancelar venta/ }).last().click();
  await text("Venta cancelada");
  await shot("140-cancelled");
  await inDialog("Cerrar").click();
  await page.locator(".amount-box", { hasText: "C$ 30.00" }).waitFor();
  await inDialog("Editar").click();
  await dialog().getByLabel(/^Notas/).fill("Vive al lado");
  await inDialog("Guardar").click();
  await closed();
  await page.getByLabel("Buscar por nombre o teléfono").fill("nadie");
  await text("Nadie con ese nombre o teléfono.");
  await page.getByLabel("Buscar por nombre o teléfono").fill("nunez");
  await row("Vive al lado").waitFor();
  await shot("141-customers");
  await button("Ventas").click();
  await row("Venta n.º 1 · María Núñez").click();
  await text("Nota: Recoge su hijo a las 5");
  await shot("142-sale");
  await inDialog("Cerrar").click();
  await button("Inicio").click();
  await button("Reportes").click();
  await button("Cliente").click();
  await page.locator(".report-row", { hasText: "Sin cliente" }).getByText("C$ 15.00").waitFor();
  await page.locator(".report-row", { hasText: "María Núñez" }).getByText("C$ 30.00").waitFor();
  await shot("143-report");

  // Everything out to Excel, and the prices back in
  await program.app.evaluate(({ dialog: native }, path) => { native.showSaveDialog = async (_window, options) => { globalThis.suggested = options.defaultPath; return { canceled: false, filePath: path }; }; }, target);
  await button("Volver").click();
  await button("Excel").click();
  async function sheetsOf(what) {
    await page.locator(".segments").getByRole("button", { name: what, exact: true }).click();
    await page.locator(".toast").waitFor({ state: "detached" });
    await button("Guardar archivo").click();
    await text("Archivo guardado");
    return sheets(target);
  }
  const sales = await sheetsOf("Ventas");
  assert.match(await program.app.evaluate(() => globalThis.suggested), /Ventas Pulpería La Esquina \d{4}-\d\d-\d\d.*\.xlsx$/);
  assert.equal(sales.length, 4);
  assert.deepEqual(sales[0].slice(1).map((one) => [one[0], one[2], one[7], one[15], one[16] ?? null]), [["1", "30.00", null, "María Núñez", "Recoge su hijo a las 5"], ["2", "90.00", "Sí", "María Núñez", null], ["3", "15.00", null, undefined, null]]);
  assert.equal(sales[3].length, 2);
  await shot("144-export");
  const people = await sheetsOf("Clientes");
  assert.deepEqual(people[0][1].slice(0, 5), ["María Núñez", "8888-1234", "Vive al lado", "1", "30.00"]);
  await sheetsOf("Compras y gastos");
  const [list] = await sheetsOf("Productos");
  assert.deepEqual(list[1], ["Cola 600 ml", "7501234567890", "Bebidas", "15.00", "10.00", null, "Unidad", "21.000", "6.000", "210.00"]);
  await choose(target);
  await text("No hay nada que guardar.");
  await inDialog("Cerrar").click();
  list[1][3] = "18.00";
  await choose(await fill(list.slice(1), list[0]));
  await text("C$ 15.00 → C$ 18.00");
  await text("No se tocarán las existencias de 2 productos");
  await shot("145-prices");
  await inDialog("Guardar 1 producto").click();
  await page.locator(".product-row", { hasText: "C$ 18.00" }).waitFor();
  assert.equal(read("SELECT COUNT(*) AS n FROM activity WHERE kind IN ('import', 'export')")[0].n, 6);
  assert.equal(readdirSync(join(data, "data", "backups")).filter((name) => name.startsWith("cruzventa-import-")).length, 2);

  // A file that is open in another program cannot be written: it says so
  await program.app.evaluate(({ dialog: native }, path) => { native.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, join(data, "missing", "x.xlsx"));
  await button("Inicio").click();
  await button("Excel").click();
  await button("Guardar archivo").click();
  await text("No se pudo guardar el archivo.");
  assert.equal(program.problems.length, 1);
  program.problems.length = 0;
  await page.locator(".toast button").click();
  await program.app.evaluate(({ dialog: native }) => { native.showSaveDialog = async () => ({ canceled: true, filePath: "" }); });
  await button("Guardar archivo").click();
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".toast").count(), 0);

  // A cashier writes customers down, and needs the owner for the rest
  await button("Ajustes").click();
  await button("Activar PIN").click();
  await field("Tu nombre").or(dialog().getByLabel("Nombre", { exact: true })).first().fill("Ana");
  await field("PIN").fill("1111");
  await field("Repite el PIN").fill("1111");
  await button("Activar PIN").last().click();
  await page.locator("dialog input[type=checkbox]").check();
  await dialog().getByRole("button", { name: "Listo" }).click();
  await closed();
  await button("Nuevo usuario").click();
  await inField("Nombre").fill("Luis");
  await field("PIN").fill("2222");
  await field("Repite el PIN").fill("2222");
  await inDialog("Guardar").click();
  await closed();
  await enter("Luis", "2222");
  await button("Inicio").click();
  await button("Clientes").click();
  await button("Nuevo cliente").click();
  await inField("Nombre").fill("Pedro");
  await inDialog("Guardar").click();
  await row("Pedro").click();
  await inDialog("Editar").click();
  await inDialog("Quitar cliente").click();
  await text("Para quitar un cliente, el dueño escribe su PIN.");
  await pin("1111");
  await inDialog("Quitar").click();
  await closed();
  await row("Pedro").waitFor({ state: "detached" });
  await button("Volver").click();
  await button("Excel").click();
  await text("Solo el dueño puede hacerlo.");
  await button("Entrar con el PIN del dueño").click();
  await pin("1111");
  await button("Clientes").click();
  await program.app.evaluate(({ dialog: native }, path) => { native.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, target);
  await button("Guardar archivo").click();
  await text("Archivo guardado");
  await button("Inicio").click();
  await button("Excel").click();
  await button("Entrar con el PIN del dueño").waitFor();
  await enter("Ana", "1111");
  await button("Ajustes").click();
  await button("Registro de actividad").click();
  await text("Datos exportados a Excel · Clientes");
  await text("Productos importados de Excel · nuevos: 0, cambiados: 1");
  await shot("146-log");
  await inDialog("Cerrar").click();

  // In English, in the dark and on a phone
  await button("English").click();
  await button("Dark").click();
  await resize(390, 760);
  await button("Home").click();
  await button("Excel").click();
  await text("Import products");
  await shot("147-excel-phone");
  await checkTouch();
  await button("Back").click();
  await button("Customers").click();
  await row("María Núñez").click();
  await shot("148-customer-phone");
  await inDialog("Close").click();
  await button("Sell").click();
  await page.locator(".tile", { hasText: "Cola" }).click();
  await page.locator(".ticket-bar").click();
  await shot("149-sell-phone");
  await checkTouch();
});
