// Quotes, orders, layaways and points: from the sale that is kept to the money in the drawer and the products that leave.
import assert from "node:assert/strict";
import * as program from "./desktop-app.mjs";
const { button, check, checkTouch, crash, field, resize, shot } = program;
const page = new Proxy({}, { get: (_, key) => (typeof program.page[key] === "function" ? program.page[key].bind(program.page) : program.page[key]) });

const text = (value) => page.getByText(value).and(page.locator(":visible")).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const none = async (locator, why) => assert.equal(await locator.count(), 0, why);
const toast = async (value) => { await page.locator(".toast", { hasText: value }).waitFor(); await page.locator(".toast").waitFor({ state: "detached" }); };
const saved = async (work) => { await work(); await toast("Guardado"); };
const nav = (name) => page.locator(".nav").getByRole("button", { name, exact: true });
const tile = (name) => page.locator(".tile", { hasText: name });
const total = (value) => page.locator(".ticket-total b", { hasText: value }).waitFor();
const detail = (name, value) => dialog().locator(".detail-row", { hasText: name }).filter({ hasText: value }).first().waitFor();
const order = (name) => page.locator(".sale-row", { hasText: name });
const day = (move) => page.evaluate((n) => { const d = new Date(); d.setDate(d.getDate() + n); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((v) => String(v).padStart(2, "0")).join("-"); }, move);
async function phone(name) {
  await resize(390, 760);
  await shot(name);
  await checkTouch();
  await resize(1280, 800);
}
async function product(name, price, stock) {
  await button("Nuevo producto").click();
  await field("Nombre").fill(name);
  await field("Precio").fill(price);
  await page.getByLabel(/^Llevar existencias/).check();
  await field("¿Cuántas hay ahora?").fill(stock);
  await saved(() => button("Guardar").click());
}
async function keep(kind) {
  await button("Guardar para después").click();
  await inDialog(kind).click();
}
/** Charges what is left with a bill of 500. */
async function finish(next) {
  await field(/^Recibido/).fill("500");
  await button("Terminar venta").click();
  await page.waitForTimeout(750);
  await inDialog(next).click();
}

await check("Orders check", async () => {
  await field("Nombre del negocio").fill("Mueblería");
  await field("Moneda principal").selectOption("NIO");
  await button("Empezar").click();
  await nav("Productos").click();
  await product("Silla", "150", "10");
  await product("Mesa", "400", "3");

  // A quote: prices without stock or money
  await nav("Vender").click();
  await tile("Silla").click();
  await tile("Silla").click();
  await total("300.00");
  await shot("220-sell");
  await button("Guardar para después").click();
  await text("Guarda los precios de hoy");
  await dialog().getByLabel(/^Válida hasta/).fill(await day(5));
  await shot("221-keep");
  await phone("221-keep-phone");
  await inDialog("Guardar").click();
  await dialog().getByRole("heading", { name: "Cotización n.º 1" }).waitFor();
  await toast("Los precios quedan");
  await shot("222-quote");
  await inDialog("Ver y compartir").click();
  await dialog().getByRole("img", { name: /Cotización n.º 1.*Válida hasta.*Los productos no quedan separados.*no es una factura/ }).waitFor();
  await shot("223-quote-paper");
  await inDialog("Cerrar").click();
  await inDialog("Cerrar").click();
  await tile("Silla").getByText("Hay 10").waitFor();

  // The price goes up: the quote keeps its own
  await nav("Productos").click();
  await page.locator(".product-row", { hasText: "Silla" }).click();
  await field("Precio").fill("180");
  await saved(() => button("Guardar").click());

  // A layaway asks who it is for
  await nav("Vender").click();
  await tile("Mesa").click();
  await keep("Apartado");
  await inDialog("Guardar").click();
  await text("Elige un cliente.");
  await inDialog("Nuevo cliente").click();
  await dialog().getByLabel("Nombre").fill("Ana Pérez");
  await dialog().getByLabel(/^Teléfono/).fill("8888-1234");
  await inDialog("Guardar").click();
  await dialog().getByText("Ana Pérez").waitFor();
  await dialog().getByLabel(/^Último día para pagar/).fill(await day(-1));
  await shot("224-layaway-form");
  await inDialog("Guardar").click();
  await dialog().getByRole("heading", { name: "Apartado n.º 2" }).waitFor();
  await toast("Los precios quedan");
  // Money needs an open shift
  await inDialog("Recibir abono").click();
  await dialog().getByLabel(/^Dinero inicial/).first().fill("100");
  await inDialog("Abrir turno").click();
  await dialog().getByLabel("¿Cuánto recibes?").fill("401");
  await inDialog("Recibir abono").click();
  await text("Sobra dinero").catch(() => page.locator('dialog [aria-invalid="true"]').waitFor());
  await dialog().getByLabel("¿Cuánto recibes?").fill("100");
  await shot("225-advance");
  await phone("225-advance-phone");
  await saved(() => inDialog("Recibir abono").click());
  await detail("Falta", "300.00");
  await inDialog("Recibir abono").click();
  await inDialog("Tarjeta").click();
  await dialog().getByLabel("¿Cuánto recibes?").fill("50");
  await saved(() => inDialog("Recibir abono").click());
  await detail("Falta", "250.00");
  await shot("226-layaway");
  await phone("226-layaway-phone");
  await inDialog("Ver y compartir").click();
  await dialog().getByRole("img", { name: /Apartado n.º 2.*Abono · Efectivo.*100.00.*Falta: C\$ 250.00/ }).waitFor();
  await shot("227-layaway-paper");
  await inDialog("Cerrar").click();
  // The machine stops: everything is there
  await crash();
  await tile("Mesa").getByText("Hay 2").waitFor();
  await nav("Inicio").click();
  await text("Apartados con la fecha vencida: 1");
  await shot("228-home");
  await page.locator(".notice", { hasText: "Apartados" }).getByRole("button").click();
  await order("Apartado n.º 2 · Ana Pérez").getByText("Falta C$ 250.00").waitFor();
  await button("Todo").click();
  await order("Cotización n.º 1").waitFor();
  await shot("229-list");
  await phone("229-list-phone");

  // A payment written by mistake goes back, the rest is charged and it leaves
  await order("Apartado n.º 2").click();
  await dialog().getByRole("button", { name: /^Devolver: C\$ 50/ }).click();
  await dialog().getByRole("button", { name: "Devolver", exact: true }).click();
  await detail("Falta", "300.00");
  await inDialog("Cobrar y entregar").click();
  await dialog().locator(".pay-total b", { hasText: "300.00" }).waitFor();
  await finish("Cerrar");
  await text(/^Se entregó el/);
  await inDialog("Ver venta n.º 1").click();
  await detail("Abono · Efectivo", "100.00");
  await shot("230-sale");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await none(order("Apartado"), "It is delivered");

  // The quote becomes an order at its prices, and is cancelled with its money
  await order("Cotización n.º 1").click();
  await inDialog("Pasar a pedido o apartado").click();
  await dialog().getByLabel(/^Cliente/).fill("ana");
  await dialog().getByRole("button", { name: /^Ana Pérez/ }).click();
  await dialog().getByLabel(/^Día de entrega/).fill(await day(0));
  await dialog().getByLabel(/^Dirección/).fill("Frente al parque");
  await saved(() => inDialog("Guardar").click());
  await dialog().getByRole("heading", { name: "Pedido n.º 1" }).waitFor();
  await detail("Total", "300.00");
  await inDialog("Marcar como listo").click();
  await text("Listo para entregar");
  await inDialog("Recibir abono").click();
  await inDialog("Todo lo que falta").click();
  await saved(() => inDialog("Recibir abono").click());
  await text("Pagado completo");
  await shot("231-order");
  await inDialog("Cerrar").click();
  await nav("Inicio").click();
  await text("Pedidos por entregar: 1");
  await nav("Inventario").click();
  await button("Llegó mercancía").click();
  await page.locator("dialog .product-row", { hasText: "Silla" }).getByText("Hay 10").waitFor();
  await inDialog("Cancelar").click();
  await nav("Vender").click();
  await tile("Silla").getByText("Hay 8").waitFor();
  await nav("Inicio").click();
  await page.locator(".notice", { hasText: "Pedidos" }).getByRole("button").click();
  await order("Pedido n.º 1").click();
  await inDialog("Cancelar pedido").click();
  await text("Devuelve al cliente");
  await shot("232-cancel");
  await dialog().getByLabel(/^Motivo/).fill("Ya no la quiere");
  await inDialog("Cancelar pedido").click();
  await text(/Se canceló el .* Ya no la quiere/);
  await inDialog("Vender con precios de hoy").click();
  await total("360.00");
  await tile("Silla").getByText("Hay 10").waitFor();
  await page.locator(".ticket .sale-info", { hasText: "Ana Pérez" }).waitFor();

  // Points: off until the owner says how much
  await nav("Inicio").click();
  await button("Clientes").click();
  await button("Puntos").click();
  await dialog().getByLabel("Un punto por cada compra de").fill("10");
  await dialog().getByLabel("Cada punto vale").fill("10");
  await inDialog("Guardar").click();
  await text("Un punto debe valer menos");
  await dialog().getByLabel("Cada punto vale").fill("0.50");
  await text("Al comprar C$ 100.00 gana 10 puntos, que valen C$ 5.00: el 5%.");
  await shot("233-points-rule");
  await saved(() => inDialog("Guardar").click());
  await order("Ana Pérez").click();
  await inDialog("Ver puntos").click();
  await inDialog("Corregir puntos").click();
  await dialog().getByLabel("¿Cuántos tiene?").fill("20");
  await saved(() => inDialog("Guardar").click());
  await shot("234-points");
  await inDialog("Cerrar").click();
  await shot("235-customer");
  await inDialog("Cerrar").click();
  await nav("Vender").click();
  await button("Usar puntos: 20 (C$ 10.00)").click();
  await dialog().getByLabel("¿Cuántos?").fill("21");
  await inDialog("Usar puntos").click();
  await page.locator('dialog [aria-invalid="true"]').waitFor();
  await dialog().getByLabel("¿Cuántos?").fill("10");
  await shot("236-use-points");
  await inDialog("Usar puntos").click();
  await total("355.00");
  await shot("237-points-in-sale");
  await phone("237-points-in-sale-phone");
  await crash();
  await total("355.00");
  await keep("Pedido");
  await text("Los puntos no se usan ahora");
  await inDialog("Cancelar").click();
  await button("Cobrar").click();
  await field(/^Recibido/).fill("400");
  await button("Terminar venta").click();
  await text("Ana Pérez ganó puntos: 35");
  await shot("238-earned");
  await inDialog("Ver ticket").click();
  await dialog().getByRole("img", { name: /Puntos usados \(10\).*Puntos ganados: 35/ }).waitFor();
  await inDialog("Cerrar").click();
  await page.waitForTimeout(400);
  await button("Nueva venta").click();
  await nav("Ventas").click();
  await page.locator(".sale-row").first().click();
  await inDialog("Cancelar venta").click();
  await dialog().locator("form button.danger, form button.primary").last().click();
  await text("Venta cancelada");
  await page.keyboard.press("Escape");
  await nav("Inicio").click();
  await button("Clientes").click();
  await order("Ana Pérez").click();
  await dialog().getByText("Puntos: 20").waitFor();
  await inDialog("Cerrar").click();

  // The count of the shift says where the money came from
  await nav("Caja").click();
  await button("Hacer corte").click();
  await text("Contar la caja");
  // 100 + 100 (layaway) + 500 - 200, and what came in and went out of the order and the other sale
  await field("C$ 500.00: ¿cuántos hay?").fill("1");
  await shot("239-count");
  await button("Terminar corte").click();
  await button("Sí, terminar").click();
  await text("Corte terminado");
  await page.locator(".detail-row", { hasText: "Debía haber" }).first().getByText("C$ 500.00").waitFor();
  await page.locator(".report-difference", { hasText: "Cuadra" }).waitFor();
  await text("Abonos recibidos");
  await text("Abonos devueltos");
  await text("Tarjeta: abonos devueltos");
  await shot("240-report");
  await button("Cerrar").click();

  // In the dark, and without it
  await nav("Ajustes").click();
  await button("Oscuro").click();
  await saved(() => page.getByRole("checkbox", { name: /^Clientes/ }).click());
  await nav("Inicio").click();
  await button("Cotizaciones, pedidos y apartados").click();
  await button("Terminados").click();
  await order("Apartado n.º 2").click();
  await shot("241-dark");
  await inDialog("Cerrar").click();
  await nav("Ajustes").click();
  await saved(() => page.getByRole("checkbox", { name: /^Cotizaciones/ }).click());
  await nav("Vender").click();
  await tile("Mesa").click();
  await none(button("Guardar para después"), "It is off");
  await nav("Inicio").click();
  await button("Reportes").waitFor();
  await none(button("Cotizaciones, pedidos y apartados"), "It is off");
  assert.deepEqual(program.problems, []);
});
