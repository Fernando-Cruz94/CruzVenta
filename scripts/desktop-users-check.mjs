// Walks through people, PINs, discounts, cancellations and returns in the real Windows program.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { button, check, checkTouch, crash, data, field, page, resize, shot } from "./desktop-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const gone = (value) => page.getByText(value).first().waitFor({ state: "detached" });
const dialog = () => page.locator("dialog").last();
const read = (sql) => {
  const db = new DatabaseSync(join(data, "data", "cruzventa.db"), { readOnly: true });
  try { return db.prepare(sql).all().map((row) => ({ ...row })); } finally { db.close(); }
};
const pin = async (digits) => {
  for (const digit of digits) await button(digit).last().click();
  await dialogOrLock("Entrar", "Permitir").click();
};
const dialogOrLock = (enter, allow) => page.locator(".pin button.primary").filter({ hasText: new RegExp(`^(${enter}|${allow})$`) }).last();
const enter = async (name, digits) => {
  if (await page.locator(".lock").count() === 0) await page.locator(".who:visible").click();
  await button(name).click();
  await pin(digits);
  await page.locator(".lock").waitFor({ state: "detached" });
};
const tile = (name) => page.locator(".tile", { hasText: name }).click();
async function charge(received) {
  await button("Cobrar").click();
  await field(/^Recibido/).fill(received);
  await button("Terminar venta").click();
  await text("Venta terminada");
  await page.waitForTimeout(800);
  await button("Nueva venta").click();
}
const openSale = async (number) => {
  await button("Ventas").click();
  await page.locator(".sale-row", { hasText: `Venta n.º ${number}` }).click();
  await dialog().getByRole("heading", { name: `Venta n.º ${number}` }).waitFor();
};

await check("Users check", async () => {
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  for (const [name, cost, price, stock] of [["Café 1 lb", "80", "100", "20"], ["Queso", "40", "50", "10"]]) {
    await button("Productos").click();
    await button("Nuevo producto").click();
    await field("Nombre").fill(name);
    await field("Costo (opcional)").fill(cost);
    await field("Precio").fill(price);
    if (name === "Queso") await field("Se vende por").selectOption("lb");
    await page.getByLabel(/^Llevar existencias/).check();
    await field("¿Cuántas hay ahora?").fill(stock);
    await button("Guardar").click();
    await page.locator(".product-row", { hasText: name }).waitFor();
  }
  await button("Caja").click();
  await button("Abrir turno").click();
  await field("Dinero inicial en Córdoba").fill("1000");
  await button("Abrir turno").last().click();
  await text("Turno n.º 1");
  assert.equal(await page.locator(".who").count(), 0, "Without PIN nothing changes");

  // A discount without PIN: percentage, kept while the sale grows
  await button("Vender").click();
  await tile("Café 1 lb");
  await button("Descuento").click();
  await button("Aplicar").click();
  await text("Escribe un porcentaje mayor que 0 y hasta 100.");
  await button("10%").click();
  await dialog().getByText("C$ 90.00").waitFor();
  await shot("60-discount");
  await button("Aplicar").click();
  await page.locator(".ticket-total", { hasText: "C$ 90.00" }).waitFor();
  await tile("Café 1 lb");
  await page.locator(".ticket-total", { hasText: "C$ 180.00" }).waitFor();
  await shot("61-discount-ticket");
  await crash();
  await page.locator(".ticket-total", { hasText: "C$ 180.00" }).waitFor();
  await charge("200");

  // Turning the PIN on
  await button("Ajustes").click();
  await button("Activar PIN").click();
  await button("Activar PIN").last().click();
  await dialog().locator(".field-error").first().waitFor();
  await field("Nombre").fill("Fernanda");
  await field("PIN").fill("1111");
  await field("Repite el PIN").fill("1112");
  await button("Activar PIN").last().click();
  await text("Los dos PIN no son iguales.");
  await field("Repite el PIN").fill("1111");
  await shot("62-pin-on");
  await button("Activar PIN").last().click();
  const code = await dialog().locator(".code").textContent();
  await shot("63-code");
  // Nothing happens until the code is on paper
  await button("Listo").click({ force: true });
  await page.keyboard.press("Escape");
  await dialog().locator(".code").waitFor();
  await field("Ya lo anoté").check();
  await button("Listo").click();
  await button("Nuevo usuario").click();
  await field("Nombre").fill("Luis");
  await field("PIN").fill("2222");
  await field("Repite el PIN").fill("2222");
  await shot("64-user");
  await checkTouch();
  await button("Guardar").last().click();
  await page.locator(".list-row", { hasText: "Luis" }).waitFor();
  await page.locator(".panel", { hasText: "Usuarios y PIN" }).scrollIntoViewIfNeeded();
  await shot("65-users");

  // An open sale and a half-written form wait behind the lock
  await button("Vender").click();
  await tile("Queso");
  await button("Productos").click();
  await page.locator(".product-row", { hasText: "Queso" }).click();
  await field("Precio").fill("55");
  await page.locator(".who:visible").click();
  await page.locator(".lock").waitFor();
  assert.equal(await page.locator(".shell").isVisible(), false);
  await shot("66-lock");
  await checkTouch();
  await page.keyboard.type("9999");
  await page.keyboard.press("Enter");
  await text("Ese PIN no es correcto.");
  await page.keyboard.type("1111");
  await page.keyboard.press("Enter");
  await page.locator(".lock").waitFor({ state: "detached" });
  assert.equal(await field("Precio").inputValue(), "55.00");

  // The cashier finds the open sale, and nothing of the owner's
  await enter("Luis", "2222");
  await page.locator(".ticket-line", { hasText: "Queso" }).waitFor();
  await button("Productos").click();
  await page.locator(".product-row", { hasText: "Queso" }).waitFor();
  assert.equal(await page.getByText("Ganancia").count(), 0, "Costs are only for owners");
  await page.locator(".product-row", { hasText: "Queso" }).click();
  await text("Permiso del dueño");
  await shot("67-approve");
  await pin("2222");
  await text("Ese PIN no es correcto.");
  await button("Cancelar").click();
  assert.equal(await page.locator(".editor form").count(), 0);
  await page.locator(".product-row", { hasText: "Queso" }).click();
  await pin("1111");
  await field("Precio").waitFor();
  assert.equal(await field("Costo (opcional)").count(), 0);
  await field("Precio").fill("52");
  await button("Guardar").click();
  await page.locator(".product-row", { hasText: "C$ 52.00" }).waitFor();
  assert.deepEqual(read("SELECT cost, price FROM products WHERE name = 'Queso'"), [{ cost: 4000, price: 5200 }]);
  await button("Ajustes").click();
  await button("Entrar con el PIN del dueño").waitFor();
  assert.equal(await button("Recuperar datos").count(), 0);
  await shot("68-settings-cashier");
  await button("Inventario").click();
  await button("Llegó mercancía").click();
  await text("Para mover el inventario");
  await page.keyboard.press("Escape");
  await button("Caja").click();
  await button("Salida").click();
  await text("Para sacar dinero de la caja");
  await button("Cancelar").click();

  // A discount approved for one total ends when the sale changes
  await button("Vender").click();
  await button("Descuento").click();
  await pin("1111");
  await button("Dinero").click();
  await field("Dinero").fill("2");
  await button("Aplicar").click();
  await page.locator(".ticket-total", { hasText: "C$ 50.00" }).waitFor();
  await tile("Queso");
  await text("El descuento se quitó porque la venta cambió.");
  await page.locator(".ticket-total", { hasText: "C$ 104.00" }).waitFor();
  await tile("Café 1 lb");
  await charge("204");

  // Returning a part, one of them damaged; then cancelling the rest
  await openSale(2);
  await button("Devolver productos").click();
  await pin("1111");
  await button("Terminar devolución").click();
  await text("Escribe al menos una cantidad");
  await field("Cantidad que devuelve: Queso").fill("2.5");
  await button("Terminar devolución").click();
  await field("Cantidad que devuelve: Queso").fill("0.5");
  await button("Agregar uno: Café 1 lb").click();
  await dialog().locator(".return-line", { hasText: "Café" }).getByRole("checkbox").check();
  await dialog().locator(".change-box", { hasText: "C$ 126.00" }).waitFor();
  await shot("69-return");
  await checkTouch();
  await button("Terminar devolución").dblclick();
  await text("Devolución guardada");
  await dialog().getByText("Devuelto: 0.5").waitFor();
  await shot("70-sale-returned");
  assert.deepEqual(read("SELECT p.name, SUM(m.quantity) AS stock FROM products p JOIN stock_movements m ON m.product_id = p.id GROUP BY p.id ORDER BY p.name"),
    [{ name: "Café 1 lb", stock: 17_000 }, { name: "Queso", stock: 8500 }]);
  await button("Cancelar venta").click();
  await pin("1111");
  await dialog().locator(".change-box", { hasText: "C$ 78.00" }).waitFor();
  await field("Motivo").selectOption({ label: "Otro" });
  await button("Cancelar venta").last().click();
  await text("Escribe para qué fue.");
  await field("Nota (opcional)").or(field("Nota")).fill("Se equivocó de pedido");
  await shot("71-cancel");
  await button("Cancelar venta").last().dblclick();
  await text("Venta cancelada");
  assert.equal(await button("Devolver productos").count(), 0);
  await button("Cerrar").last().click();
  await page.locator(".sale-row", { hasText: "Cancelada" }).waitFor();
  await shot("72-sales");
  await crash();
  await text("Escribe tu PIN para entrar.").catch(() => text("¿Quién eres?"));
  assert.deepEqual(read("SELECT kind, total FROM refunds ORDER BY rowid"), [{ kind: "return", total: 12_600 }, { kind: "cancel", total: 7800 }]);

  // The cashier counts the drawer: 1000 + 180 + 204 - 204
  await enter("Luis", "2222");
  await button("Caja").click();
  await button("Hacer corte").click();
  await field("C$ 100.00: ¿cuántos hay?").fill("11");
  await field("C$ 50.00: ¿cuántos hay?").fill("1");
  await field("Otras monedas o billetes").first().fill("30");
  await button("Terminar corte").click();
  await button("Sí, terminar").click();
  await text("Corte terminado");
  await text("Hizo el corte Luis");
  await page.locator(".detail-row", { hasText: "Cancelaciones y devoluciones" }).first().getByText("-C$ 204.00").or(page.getByText("−C$ 204.00")).first().waitFor();
  await page.locator(".report-difference", { hasText: "Cuadra" }).first().waitFor();
  await shot("73-report");
  await button("Cerrar").click();

  // Five wrong PINs make everyone wait, also after closing the program
  await page.locator(".who:visible").click();
  await button("Fernanda").click();
  for (let n = 0; n < 5; n++) { await pin("0000"); await page.locator(".pin .field-error").filter({ hasText: /./ }).waitFor(); }
  await text("Demasiados intentos. Espera 30 segundos.");
  await crash();
  await button("Fernanda").click();
  await pin("1111");
  await text(/Espera \d+ segundos/);
  await shot("74-wait");
  {
    const db = new DatabaseSync(join(data, "data", "cruzventa.db"));
    db.exec("UPDATE local_meta SET value = '{\"fails\":0,\"until\":0}' WHERE key = 'pin_fails'");
    db.close();
  }
  // The code on paper
  await button("Olvidé mi PIN").click();
  await field("Código de recuperación").fill("AAAA-AAAA-AAAA");
  await field("PIN").fill("3333");
  await field("Repite el PIN").fill("3333");
  await button("Guardar").click();
  await text("Ese código no es correcto.");
  await field("Código de recuperación").fill(code.toLowerCase());
  await shot("75-recover");
  await button("Guardar").click();
  await text("Tu código de recuperación");
  assert.notEqual(await dialog().locator(".code").textContent(), code);
  await field("Ya lo anoté").check();
  await button("Listo").click();
  await page.locator(".lock").waitFor({ state: "detached" });

  // The log tells who did it and who allowed it
  await button("Ajustes").click();
  await button("Registro de actividad").click();
  await page.locator(".list-row", { hasText: "Cambio de precio · Queso · C$ 50.00 → C$ 52.00" }).getByText("Luis · Lo permitió Fernanda").waitFor();
  await page.locator(".list-row", { hasText: "Venta cancelada · Venta n.º 2 · C$ 78.00" }).waitFor();
  assert.equal(await dialog().getByText("Venta cobrada").count(), 0);
  await shot("76-activity");
  await button("Todo").click();
  await dialog().getByText("Venta cobrada").first().waitFor();
  await field("Nombre").selectOption({ label: "Luis" });
  await gone("PIN activado");
  await button("Cerrar").last().click();

  // It locks by itself
  await field("Bloquear si nadie lo usa durante").selectOption("1");
  await text("Guardado").catch(() => {});
  await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 61_000; document.dispatchEvent(new Event("visibilitychange")); });
  await page.locator(".lock").waitFor();
  await enter("Fernanda", "3333");

  // A dialog that was open waits with what was written, and nobody sees it meanwhile
  await button("Vender").click();
  await button("Precio libre").click();
  await field("Precio").fill("12");
  await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 61_000; document.dispatchEvent(new Event("visibilitychange")); });
  await page.locator(".lock").waitFor();
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await enter("Fernanda", "3333");
  assert.equal(await field("Precio").inputValue(), "12");
  await button("Cancelar").click();

  // Phone, dark and English
  await resize(400, 780);
  await button("Vender").click();
  await tile("Café 1 lb");
  await shot("77-phone-sell");
  await page.locator(".ticket-bar").click();
  await shot("78-phone-ticket");
  await page.locator(".ticket-close").click();
  await openSale(1);
  await button("Devolver productos").click();
  await text("No hay un turno abierto. Abre uno en Caja.");
  await button("Cerrar").first().click();
  await button("Cerrar").last().click();
  await button("Caja").click();
  await button("Abrir turno").click();
  await button("Abrir turno").last().click();
  await text("Turno n.º 2");
  await openSale(1);
  await button("Devolver productos").click();
  await shot("79-phone-return");
  await checkTouch();
  await button("Volver").click();
  await button("Cerrar").last().click();
  await button("Ajustes").click();
  await button("Oscuro").click();
  await button("English").click();
  await page.locator(".panel", { hasText: "Users and PIN" }).scrollIntoViewIfNeeded();
  await shot("80-phone-users-dark");
  await button("Activity log").click();
  await shot("81-phone-activity-dark");
  await button("Close").last().click();
  await page.locator(".who:visible").click();
  await shot("82-phone-lock-dark");
  await checkTouch();
  await pin2("3333");
  await resize(1280, 800);
  await button("Turn off PIN").click();
  await button("Turn off PIN").last().click();
  await page.locator(".who").first().waitFor({ state: "detached" });
});
async function pin2(digits) { await page.keyboard.type(digits); await page.keyboard.press("Enter"); await page.locator(".lock").waitFor({ state: "detached" }); }
