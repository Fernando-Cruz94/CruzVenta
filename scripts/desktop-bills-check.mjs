// Purchases, expenses, debts, suppliers, price changes and the real profit in the Windows program, with and without PIN.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as program from "./desktop-app.mjs";
const { button, check, checkTouch, crash, data, field, resize, shot } = program;
const page = new Proxy({}, { get: (_, key) => (typeof program.page[key] === "function" ? program.page[key].bind(program.page) : program.page[key]) });

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const inField = (name) => dialog().getByLabel(name, { exact: true });
const read = (sql) => {
  const db = new DatabaseSync(join(data, "data", "cruzventa.db"), { readOnly: true });
  try { return db.prepare(sql).all().map((row) => ({ ...row })); } finally { db.close(); }
};
const pin = async (digits) => { await page.locator(".pin").last().waitFor(); await page.keyboard.type(digits); await page.keyboard.press("Enter"); };
const enter = async (name, digits) => { await page.locator(".who:visible").click(); await button(name).click(); await pin(digits); await page.locator(".lock").waitFor({ state: "detached" }); };
const figure = (title, amount) => page.locator(".figure", { hasText: title }).getByText(amount, { exact: true }).waitFor();
const detail = (title, amount) => page.locator(".detail-row", { hasText: title }).getByText(amount, { exact: true }).first().waitFor();
const box = (value) => page.locator(".amount-box", { hasText: value }).last().waitFor();
const product = () => read("SELECT p.name, p.cost, p.price, (SELECT SUM(quantity) FROM stock_movements m WHERE m.product_id = p.id) AS stock FROM products p ORDER BY p.name");
const drawer = () => Object.fromEntries(read("SELECT currency, SUM(amount) AS amount FROM drawer GROUP BY currency").map((row) => [row.currency, row.amount]));
const openBills = async (tab) => { await button("Inicio").click(); await button("Compras y gastos").click(); if (tab) await button(tab).click(); };

await check("Bills check", async () => {
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  await button("Productos").click();
  await button("Nuevo producto").click();
  await field("Nombre").fill("Cola");
  await field("Costo (opcional)").fill("10");
  await field("Precio").fill("15");
  await page.getByLabel(/^Llevar existencias/).check();
  await field("¿Cuántas hay ahora?").fill("5");
  await button("Nueva presentación").click();
  await field("Nombre").last().fill("Caja");
  await field("Contiene (Unidad)").fill("24");
  await field("Precio").last().fill("330");
  await button("Agregar").click();
  await button("Guardar").click();
  await page.locator(".product-row", { hasText: "Cola" }).waitFor();
  await button("Caja").click();
  await button("Abrir turno").click();
  await field("Dinero inicial en Córdoba").fill("1000");
  await field("Dinero inicial en Dólar").fill("50");
  await button("Abrir turno").last().click();
  await text("Turno n.º 1");

  // A purchase, starting from the stock, that survives the power going out before it is finished
  await button("Inventario").click();
  await button("Anotar compra").click();
  await text("Agrega cada producto de la factura");
  await shot("110-purchase-empty");
  await button("Guardar compra").click();
  await text("Agrega al menos un producto.");
  await button("Cerrar").click();
  await button("Nuevo").click();
  await inField("Nombre").fill("Distribuidora Ñandú");
  await inField("Teléfono (opcional)").fill("2222-3344");
  await inDialog("Guardar").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.equal(await field("Proveedor").locator("option:checked").textContent(), "Distribuidora Ñandú");
  await field("Número de factura (opcional)").fill("A-104");
  await button("Agregar producto").click();
  await page.locator(".product-row", { hasText: "Cola" }).click();
  await inDialog("Agregar").click();
  await text("Escribe una cantidad.");
  await inField("Cantidad (Caja)").fill("2");
  await inField("Costo de cada uno").fill("264");
  assert.equal(await inField("Costo de todo").inputValue(), "528.00");
  await text("Costo por unidad: C$ 11.00");
  await shot("111-purchase-line");
  await checkTouch();
  await inField("Costo de todo").fill("576");
  assert.equal(await inField("Costo de cada uno").inputValue(), "288.00");
  await inDialog("Agregar").click();
  // A product that did not exist yet
  await inDialog("Nuevo producto").click();
  await inField("Nombre").fill("Galletas");
  await inField("Precio").fill("8");
  await inDialog("Guardar").click();
  await inField("Cantidad (Unidad)").fill("20");
  await inField("Costo de cada uno").fill("5");
  assert.ok(await dialog().getByLabel(/^Llevar existencias desde esta compra/).isChecked());
  await inDialog("Agregar").click();
  await inDialog("Cerrar").click();
  await box("C$ 676.00");
  await page.waitForTimeout(300);
  await crash();
  await openBills();
  await text("Tienes una compra sin terminar.");
  await button("Seguir").click();
  await box("C$ 676.00");
  await field("¿Cuánto pagas ahora?").fill("700");
  await button("Guardar compra").click();
  await text("Escribe una cantidad mayor que cero y hasta C$ 676.00.");
  await field("¿Cuánto pagas ahora?").fill("276");
  await text("Quedas debiendo C$ 400.00.");
  const soon = new Date(Date.now() + 3 * 86_400_000);
  await field("Fecha límite para pagar (opcional)").fill(`${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}`);
  await field("Fecha límite para pagar (opcional)").scrollIntoViewIfNeeded();
  await shot("112-purchase-pay");
  await checkTouch();
  await button("Guardar compra").dblclick();

  // The cost went up: change one price and leave the other
  await text("Estos productos subieron de costo");
  await detail("Con el precio de C$ 15.00 te quedan", "C$ 3.00");
  await shot("113-raises");
  await checkTouch();
  await page.getByLabel("Cambiar el precio a C$ 18.00", { exact: true }).check();
  await field("Nuevo precio de Cola").fill("17.50");
  await text("Te quedarían C$ 5.50.");
  await button("Cambiar precios").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.deepEqual(product(), [{ name: "Cola", cost: 1200, price: 1750, stock: 53_000 }, { name: "Galletas", cost: 500, price: 800, stock: 20_000 }]);
  assert.deepEqual(drawer(), { NIO: 72_400, USD: 5000 });
  assert.equal(read("SELECT COUNT(*) AS n FROM bills")[0].n, 1);
  await shot("114-purchases");

  // What is owed is paid in dollars, a part, and that payment is undone
  await button("Por pagar").click();
  await box("C$ 400.00");
  await shot("115-owed");
  await page.locator(".sale-row", { hasText: "Distribuidora Ñandú" }).click();
  await button("Pagar").click();
  await inDialog("Dólar").click();
  assert.equal(await inField("¿Cuánto pagas ahora?").inputValue(), "10.93");
  await inField("¿Cuánto pagas ahora?").fill("5");
  await text("Quedas debiendo C$ 217.00.");
  await shot("116-pay");
  await inDialog("Guardar pago").click();
  await page.getByText("US$ 5.00 · De la caja").waitFor();
  assert.deepEqual(drawer(), { NIO: 72_400, USD: 4500 });
  await shot("117-bill");
  await checkTouch();
  await button("Anular pago").last().click();
  await inDialog("Anular pago").click();
  await text("Pago anulado");
  assert.deepEqual(drawer(), { NIO: 72_400, USD: 5000 });
  await button("Pagar").click();
  await inDialog("Guardar pago").click();
  await page.locator("dialog").nth(1).waitFor({ state: "detached" });
  await detail("Queda por pagar", "Pagado");
  await button("Cerrar").last().click();
  await text("No debes nada.");

  // Expenses: with a reminder, a kind of its own, and from the drawer
  await button("Gastos").click();
  await button("Nuevo gasto").click();
  await inDialog("Guardar").click();
  await text("Escribe una cantidad mayor que cero.");
  await inField("¿En qué se gastó?").selectOption("rent");
  await inField("Cantidad").fill("50");
  await inDialog("De otro lado").click();
  await dialog().getByLabel(/^Recordármelo cada mes/).check();
  await dialog().getByLabel(/^Recordármelo cada mes/).scrollIntoViewIfNeeded();
  await shot("118-expense");
  await checkTouch();
  await inDialog("Guardar").click();
  await text("Se repiten cada mes");
  await button("Nuevo gasto").click();
  await inDialog("Nuevo tipo de gasto").click();
  await inField("Nombre").fill("Hielo");
  await inDialog("Guardar").click();
  await page.locator("dialog").nth(1).waitFor({ state: "detached" });
  await inField("Cantidad").fill("12.50");
  await inDialog("Guardar").click();
  await page.locator(".sale-row", { hasText: "Hielo" }).waitFor();
  await shot("119-expenses");
  await button("Caja").click();
  await button("Salida").click();
  await field("Motivo").selectOption("expense");
  await inField("Cantidad").fill("7.50");
  await shot("120-expense-drawer");
  await inDialog("Guardar").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  await page.locator(".detail-row", { hasText: "Gasto de la tienda" }).first().waitFor();
  // 724.00 - 400.00 - 12.50 - 7.50
  assert.deepEqual(drawer(), { NIO: 30_400, USD: 5000 });

  // A sale, waste, and the real profit
  await button("Vender").click();
  await page.locator(".tile", { hasText: "Galletas" }).click();
  await button("Cobrar").click();
  await field(/^Recibido/).fill("8");
  await button("Terminar venta").click();
  await text("Venta terminada");
  await page.waitForTimeout(800);
  await button("Nueva venta").click();
  await button("Inventario").click();
  await button("Merma").click();
  await page.locator(".product-row", { hasText: "Cola" }).click();
  await dialog().getByLabel("Unidad", { exact: true }).fill("1");
  await inDialog("Guardar").click();
  await inDialog("Cancelar").click();
  await button("Inicio").click();
  await figure("Ganancia de hoy", "C$ 3.00");
  await button("Reportes").click();
  // 3.00 - 70.00 - 12.00
  await figure("Ganancia real", "-C$ 79.00");
  await detail("Gastos", "-C$ 70.00");
  await detail("Merma", "-C$ 12.00");
  await shot("121-report-real");
  await button("Gasto").click();
  await page.locator(".report-row", { hasText: "Hielo" }).getByText("C$ 12.50", { exact: true }).waitFor();

  // The purchase is cancelled: goods, money and cost go back
  await openBills("Proveedores");
  await page.locator(".sale-row", { hasText: "Distribuidora Ñandú" }).click();
  await shot("122-supplier");
  await dialog().locator(".sale-row").first().click();
  await button("Cancelar compra").click();
  assert.ok(await dialog().getByLabel(/están en la caja/).isChecked());
  await shot("123-cancel");
  await inDialog("Cancelar compra").click();
  await page.locator(".notice", { hasText: "Cancelado" }).waitFor();
  await button("Cerrar").last().click();
  assert.deepEqual(product(), [{ name: "Cola", cost: 1000, price: 1750, stock: 4000 }, { name: "Galletas", cost: 0, price: 800, stock: -1000 }]);
  assert.deepEqual(drawer(), { NIO: 98_800, USD: 5000 });

  // Two suppliers to compare
  for (const [supplier, cost] of [["Distribuidora Ñandú", "11"], ["Mercado", "10.40"]]) {
    await openBills();
    if (supplier === "Mercado") {
      await button("Proveedores").click();
      await button("Nuevo proveedor").click();
      await inField("Nombre").fill(supplier);
      await inDialog("Guardar").click();
      await page.locator("dialog").waitFor({ state: "detached" });
      await button("Compras").click();
    }
    await button("Nueva compra").click();
    await field("Proveedor").selectOption({ label: supplier });
    await button("Agregar producto").click();
    await page.locator(".product-row", { hasText: "Cola" }).click();
    await inDialog("Unidad").click();
    await inField("Cantidad (Unidad)").fill("10");
    await inField("Costo de cada uno").fill(cost);
    await inDialog("Agregar").click();
    await inDialog("Cerrar").click();
    await button("De otro lado").click();
    await button("Guardar compra").click();
    await text("Guardado");
    await page.waitForTimeout(200);
    if (await page.locator("dialog").count()) await button("Dejar los precios como están").click();
  }
  await button("Productos").click();
  await page.locator(".product-row", { hasText: "Cola" }).click();
  await button("Comparar proveedores").click();
  await dialog().locator(".detail-row", { hasText: "Mercado" }).getByText("El más barato").waitFor();
  await shot("124-prices");
  await button("Cerrar").last().click();

  // With PIN, a cashier needs the owner to see any of this
  await button("Ajustes").click();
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
  await openBills();
  await text("Aquí se ven los costos y lo que debe el negocio.");
  assert.equal(await page.locator(".sale-row").count(), 0);
  await shot("125-bills-cashier");
  await button("Entrar con el PIN del dueño").click();
  await pin("1111");
  await button("Gastos").click();
  await page.locator(".sale-row", { hasText: "Hielo" }).click();
  await button("Cancelar gasto").click();
  await pin("1111");
  await inDialog("Cancelar gasto").click();
  await page.locator(".notice", { hasText: "Cancelado" }).waitFor();
  await button("Cerrar").last().click();
  await button("Caja").click();
  await button("Salida").click();
  await pin("1111");
  await field("Motivo").selectOption("expense");
  await inField("Cantidad").fill("5");
  await inDialog("Guardar").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  await openBills();
  await text("Aquí se ven los costos y lo que debe el negocio.");

  // The drawer balances: 988 + 12.50 - 5, and 50 dollars
  await button("Caja").click();
  await button("Hacer corte").click();
  await field("Otras monedas o billetes").first().fill("995.50");
  await field("Otras monedas o billetes").last().fill("50");
  await button("Terminar corte").click();
  await button("Sí, terminar").click();
  await text("Corte terminado");
  assert.equal(await dialog().getByText("Cuadra").count(), 2);
  await button("Cerrar").click();

  // Phone, dark and English
  await enter("Fernanda", "1111");
  await resize(400, 780);
  await button("Ajustes").click();
  await button("Oscuro").click();
  await button("English").click();
  await button("Home").click();
  await shot("126-phone-home");
  await button("Purchases and expenses").click();
  await shot("127-phone-bills");
  await button("New purchase").click();
  await button("Add product").click();
  await page.locator(".product-row", { hasText: "Cola" }).click();
  await inField("Quantity (Caja)").fill("1");
  await inField("Cost of each").fill("300");
  await shot("128-phone-line");
  await inDialog("Add").click();
  await inDialog("Close").click();
  await shot("129-phone-purchase");
  await checkTouch();
});
