// A whole day in a shop, with an owner and a cashier: cards, transfers, combined payments, tickets, returns, the count and the reports.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as program from "./desktop-app.mjs";
const { button, check, checkTouch, crash, data, field, resize, shot } = program;
const page = new Proxy({}, { get: (_, key) => (typeof program.page[key] === "function" ? program.page[key].bind(program.page) : program.page[key]) });

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const read = (sql) => {
  const db = new DatabaseSync(join(data, "data", "cruzventa.db"), { readOnly: true });
  try { return db.prepare(sql).all().map((row) => ({ ...row })); } finally { db.close(); }
};
const pin = async (digits) => { await page.locator(".pin").last().waitFor(); await page.keyboard.type(digits); await page.keyboard.press("Enter"); };
const enter = async (name, digits) => { await page.locator(".who:visible").click(); await button(name).click(); await pin(digits); await page.locator(".lock").waitFor({ state: "detached" }); };
const tile = (name) => page.locator(".tile", { hasText: name }).click();
const box = (value) => dialog().locator(".amount-box", { hasText: value }).waitFor();
async function finish() {
  await button("Terminar venta").click();
  await text("Venta terminada");
}
async function next() {
  await page.waitForTimeout(800);
  await button("Nueva venta").click();
}
const openSale = async (number) => {
  await button("Ventas").click();
  await page.locator(".sale-row", { hasText: `Venta n.º ${number}` }).click();
  await dialog().getByRole("heading", { name: `Venta n.º ${number}` }).waitFor();
};
const figure = (title, amount) => page.locator(".figure", { hasText: title }).getByText(amount, { exact: true }).waitFor();
const reportRow = (name, amount) => page.locator(".report-row", { hasText: name }).getByText(amount, { exact: true }).waitFor();
const saveTo = (path) => program.app.evaluate(({ dialog: native, clipboard }, chosen) => {
  native.showSaveDialog = async () => ({ canceled: !chosen, filePath: chosen ?? "" });
  // The clipboard belongs to whoever is using the computer.
  clipboard.write = async (items) => { globalThis.copied = items.flatMap((item) => item.types); };
}, path);

await check("Day check", async () => {
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  await button("Inicio").click();
  await figure("Ventas de hoy", "C$ 0.00");
  await shot("90-home-empty");
  for (const [name, cost, price, stock] of [["Café 1 lb", "80", "100", "3"], ["Queso", "40", "50", "20"], ["Pan", "", "5", ""]]) {
    await button("Productos").click();
    await button("Nuevo producto").click();
    await field("Nombre").fill(name);
    await field("Costo (opcional)").fill(cost);
    await field("Precio").fill(price);
    if (stock) {
      await page.getByLabel(/^Llevar existencias/).check();
      await field("¿Cuántas hay ahora?").fill(stock);
      await field("Avisar cuando queden (opcional)").or(field("Avisar cuando queden")).first().fill("5");
    }
    await button("Guardar").click();
    await page.locator(".product-row", { hasText: name }).waitFor();
  }
  await button("Ajustes").click();
  await field("Teléfono (opcional)").fill("2222 3344");
  await field("Dirección (opcional)").fill("Del parque central, dos cuadras al sur y media cuadra arriba");
  await field("Mensaje al final del ticket (opcional)").fill("¡Gracias por su compra!");
  await button("Guardar").click();
  await text("Guardado");
  await button("Activar PIN").click();
  await field("Nombre").fill("Fernanda");
  await field("PIN").fill("1111");
  await field("Repite el PIN").fill("1111");
  await button("Activar PIN").last().click();
  await field("Ya lo anoté").check();
  await button("Listo").click();
  await button("Nuevo usuario").click();
  await field("Nombre").fill("Luis");
  await field("PIN").fill("2222");
  await field("Repite el PIN").fill("2222");
  await button("Guardar").last().click();
  await page.locator(".list-row", { hasText: "Luis" }).waitFor();
  await enter("Luis", "2222");
  await button("Caja").click();
  await button("Abrir turno").click();
  await field("Dinero inicial en Córdoba").fill("500");
  await button("Abrir turno").last().click();
  await text("Turno n.º 1");

  // Card: the amount comes written, and the number of a card is refused
  await button("Vender").click();
  await tile("Café 1 lb");
  await tile("Queso");
  await button("Cobrar").click();
  await shot("91-pay-cash");
  await button("Tarjeta").click();
  assert.equal(await field(/^Cantidad/).inputValue(), "150.00");
  await field("Referencia (opcional)").fill("4242 4242 4242 4242");
  await button("Terminar venta").click();
  await text("No escribas el número de la tarjeta");
  await field("Referencia (opcional)").fill("004512");
  await field(/^Cantidad/).fill("151");
  await text("No puede pasar de C$ 150.00");
  await button("Terminar venta").click();
  assert.equal(await page.getByText("Venta terminada").count(), 0);
  await field(/^Cantidad/).fill("150");
  await shot("92-pay-card");
  await checkTouch();
  await button("Terminar venta").dblclick();
  await text("Venta terminada");
  assert.equal(await dialog().getByText("Cambio", { exact: true }).count(), 0);
  await shot("93-done-card");

  // The ticket: seen, copied and saved
  await button("Ver ticket").click();
  const ticket = dialog().locator(".ticket-paper img");
  const said = await ticket.getAttribute("alt");
  for (const part of ["Pulpería La Esquina", "Venta n.º 1", "Atendió: Luis", "Total: C$ 150.00", "Tarjeta: C$ 150.00", "¡Gracias por su compra!", "no es una factura fiscal"]) assert.ok(said.includes(part), part);
  assert.ok(!said.includes("004512"));
  await shot("94-ticket");
  await checkTouch();
  const pdf = join(data, "ticket.pdf");
  await saveTo(null);
  await button("Guardar PDF").click();
  await page.waitForTimeout(300);
  assert.equal(await page.getByText("Ticket guardado").count(), 0);
  await saveTo(pdf);
  await button("Guardar PDF").click();
  await text("Ticket guardado");
  assert.equal(readFileSync(pdf).subarray(0, 8).toString(), "%PDF-1.4");
  if (process.argv[2]) (await import("node:fs")).copyFileSync(pdf, join(process.argv[2], "ticket.pdf"));
  await saveTo(join(data, "ticket.png"));
  await button("Guardar imagen").click();
  await page.waitForTimeout(400);
  assert.ok(existsSync(join(data, "ticket.png")));
  await button("Copiar imagen").click();
  await text("Imagen copiada");
  assert.deepEqual(await program.app.evaluate(() => globalThis.copied), ["image/png"]);
  await button("Cerrar").last().click();
  await next();

  // Dollars, then a transfer, then cordobas with change
  for (let n = 0; n < 2; n++) await tile("Café 1 lb");
  for (let n = 0; n < 2; n++) await tile("Queso");
  await button("Cobrar").click();
  await button("Dólar").first().click();
  await field(/^Recibido/).fill("5");
  await box("US$ 3.20");
  await button("Terminar venta").click();
  await text("Falta dinero. Complétalo o toca Agregar otro pago.");
  await button("Agregar otro pago").click();
  await text("Queda por pagar: C$ 117.00");
  await button("Transferencia").click();
  assert.equal(await field(/^Cantidad/).inputValue(), "117.00");
  await field(/^Cantidad/).fill("50");
  await field("Referencia (opcional)").fill("TR-77");
  await button("Agregar otro pago").click();
  await text("Queda por pagar: C$ 67.00");
  await field(/^Recibido/).fill("100");
  await box("C$ 33.00");
  await shot("95-pay-combined");
  await checkTouch();
  await page.getByRole("button", { name: /^Quitar pago: Transferencia/ }).click();
  await text("Queda por pagar: C$ 117.00");
  await button("Transferencia").click();
  await field(/^Cantidad/).fill("50");
  await button("Agregar otro pago").click();
  await field(/^Recibido/).fill("100");
  await finish();
  await text("Recibido: US$ 5.00 + C$ 50.00 (Transferencia) + C$ 100.00");
  await shot("96-done-combined");
  await crash();
  await page.locator(".lock").waitFor();
  await button("Luis").click();
  await pin("2222");
  await page.locator(".lock").waitFor({ state: "detached" });
  assert.deepEqual(read("SELECT kind, method, currency, amount FROM payments ORDER BY rowid"), [
    { kind: "received", method: "card", currency: "NIO", amount: 15_000 }, { kind: "received", method: "cash", currency: "USD", amount: 500 },
    { kind: "received", method: "transfer", currency: "NIO", amount: 5000 }, { kind: "received", method: "cash", currency: "NIO", amount: 10_000 },
    { kind: "change", method: "cash", currency: "NIO", amount: 3300 }]);
  await tile("Pan");
  await button("Cobrar").click();
  await button("Exacto").click();
  await finish();
  await next();

  // Money goes back to the card, and what is missing in cash
  await openSale(1);
  await dialog().getByText("Referencia: 004512").waitFor();
  await button("Devolver productos").click();
  await pin("1111");
  await button("Agregar uno: Queso").click();
  await box("C$ 50.00");
  await text("Devolver a la tarjeta");
  await shot("97-return-card");
  await button("Terminar devolución").click();
  await text("Devolución guardada");
  await dialog().getByText("Tarjeta: −C$ 50.00").waitFor();
  await shot("98-sale-card");
  await button("Ver ticket").click();
  assert.match(await dialog().locator("img").getAttribute("alt"), /Devuelto: -C\$ 50.00/);
  await button("Cerrar").last().click();
  await button("Cerrar").last().click();
  await openSale(2);
  await button("Cancelar venta").click();
  await pin("1111");
  await box("C$ 50.00");
  await box("C$ 250.00");
  await shot("99-cancel-combined");
  await button("Efectivo").click();
  await box("C$ 300.00");
  await button("Transferencia").click();
  await button("Cancelar venta").last().click();
  await text("Venta cancelada");
  await button("Cerrar").last().click();

  // The cashier sees how many sales there were, never how much
  await button("Inicio").click();
  await page.locator(".figure", { hasText: "Ventas de hoy" }).getByText("3", { exact: true }).waitFor();
  assert.equal(await page.getByText("Ganancia de hoy").count(), 0);
  await page.locator(".detail-row", { hasText: "Café 1 lb" }).waitFor();
  await shot("100-home-cashier");
  await button("Reportes").click();
  await button("Entrar con el PIN del dueño").click();
  await pin("2222");
  await text("Ese PIN no es correcto.");
  await button("Cancelar").click();
  assert.equal(await page.locator(".figure").count(), 0);

  // The drawer: 500 + 100 - 33 + 5 - 250 = 322, and 5 dollars
  await button("Caja").click();
  await button("Hacer corte").click();
  assert.equal(await page.getByText("Tarjeta y transferencia").count(), 0);
  await field("Otras monedas o billetes").first().fill("322");
  await field("US$ 5.00: ¿cuántos hay?").fill("1");
  await button("Terminar corte").click();
  await button("Sí, terminar").click();
  await text("Corte terminado");
  assert.equal(await dialog().getByText("Cuadra").count(), 2);
  await dialog().locator(".detail-row", { hasText: "Tarjeta (1)" }).getByText("C$ 150.00").waitFor();
  await dialog().locator(".detail-row", { hasText: "Transferencia: devuelto" }).getByText("-C$ 50.00").waitFor();
  await dialog().getByText("Tarjeta y transferencia").scrollIntoViewIfNeeded();
  await shot("101-cut");
  await button("Cerrar").click();

  // The owner's reports say the same as the drawer: 100 with card and 5 in cash
  await enter("Fernanda", "1111");
  await button("Inicio").click();
  await figure("Ventas de hoy", "C$ 105.00");
  await figure("Ganancia de hoy", "C$ 20.00");
  await shot("102-home-owner");
  await button("Reportes").click();
  await figure("Vendido", "C$ 105.00");
  await figure("Ganancia real", "C$ 20.00");
  await text("C$ 5.00 se vendieron sin costo anotado");
  await page.locator(".detail-row", { hasText: "Canceladas" }).getByText("1", { exact: true }).waitFor();
  await reportRow("Café 1 lb", "C$ 100.00");
  await shot("103-report");
  await button("Forma de pago").click();
  await reportRow("Tarjeta", "C$ 100.00");
  await reportRow("Transferencia", "C$ 0.00");
  await reportRow("Efectivo", "C$ 5.00");
  await button("Cajero").click();
  await reportRow("Luis", "C$ 105.00");
  await button("Últimos 7 días").click();
  await button("Día").click();
  assert.equal(await page.locator(".report-row").count(), 7);
  await shot("104-report-days");
  await checkTouch();
  await button("Ayer").click();
  await text("No hubo ventas ni gastos en estas fechas.");
  await button("Elegir").click();
  await field("Desde").fill("2026-02-02");
  await field("Hasta").fill("2026-01-01");
  await text("Elige dos fechas");
  await field("Hasta").fill("2027-12-31");
  await button("Mes").click();
  await page.locator(".report-row").nth(22).waitFor();

  // Phone, dark and English
  await button("Hoy").click();
  await figure("Vendido", "C$ 105.00");
  await resize(400, 780);
  await shot("105-phone-report");
  await button("Volver").click();
  await figure("Ventas de hoy", "C$ 105.00");
  await shot("106-phone-home");
  await openSale(2);
  await button("Ver ticket").click();
  assert.match(await dialog().locator("img").getAttribute("alt"), /VENTA CANCELADA/);
  await shot("107-phone-ticket");
  await button("Cerrar").last().click();
  await button("Cerrar").last().click();
  await button("Ajustes").click();
  await button("Oscuro").click();
  await button("English").click();
  await button("Home").click();
  await shot("108-phone-home-dark");
  await page.getByRole("navigation").getByRole("button", { name: "Sell" }).click();
  await tile("Queso");
  await page.locator(".ticket-bar").click();
  await button("Charge").click();
  await button("Open shift").last().click();
  await button("Card").click();
  await shot("109-phone-pay-dark");
  await checkTouch();
});
