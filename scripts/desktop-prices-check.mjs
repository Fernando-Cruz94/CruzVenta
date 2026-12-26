// Promotions, lists of prices and prices by quantity, from the owner who writes them to the ticket.
import assert from "node:assert/strict";
import * as program from "./desktop-app.mjs";
const { button, check, checkTouch, crash, field, resize, shot } = program;
const page = new Proxy({}, { get: (_, key) => (typeof program.page[key] === "function" ? program.page[key].bind(program.page) : program.page[key]) });

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const none = async (locator, why) => assert.equal(await locator.count(), 0, why);
const saved = async (work) => { await work(); await page.locator(".toast", { hasText: "Guardado" }).waitFor(); await page.locator(".toast").waitFor({ state: "detached" }); };
const nav = (name) => page.locator(".nav").getByRole("button", { name, exact: true });
const tile = (name) => page.locator(".tile", { hasText: name });
const total = (value) => page.locator(".ticket-total b", { hasText: value }).waitFor();
const line = (name) => page.locator(".ticket-line", { hasText: name });
async function quantity(name, value) {
  await line(name).locator(".quantity-number").click();
  await dialog().getByLabel("Cantidad").fill(String(value));
  await inDialog("Guardar").click();
}
async function pay(...shows) {
  await button("Cobrar").click();
  await button("Exacto").click();
  await button("Terminar venta").click();
  await button("Ver ticket").click();
  const label = await page.locator(".ticket-paper canvas, .ticket-paper img, .ticket-paper [aria-label]").first().evaluate((one) => one.closest(".ticket-paper").outerHTML + (one.getAttribute("aria-label") ?? ""));
  for (const one of shows) assert.ok(label.includes(one), `${one} in ${label.slice(0, 1500)}`);
  await shot(`ticket-${shows[0].replace(/\W/g, "")}`);
  await inDialog("Cerrar").click();
  await page.waitForTimeout(750);
  await button("Nueva venta").click();
}

await check("Prices check", async () => {
  await field("Nombre del negocio").fill("Pulpería");
  await field("Moneda principal").selectOption("NIO");
  await button("Empezar").click();
  await nav("Productos").click();
  for (const [name, price] of [["Cola", "20"], ["Pan", "5"], ["Queso", "80"]]) {
    await button("Nuevo producto").click();
    await field("Nombre").fill(name);
    await field("Precio").fill(price);
    if (name === "Cola") {
      await button("Agregar presentación").or(button("Nueva presentación")).first().click();
      await dialog().getByLabel("Nombre").fill("Caja");
      await dialog().getByLabel(/^Contiene|Cuánt/).fill("12");
      await dialog().getByLabel("Precio").fill("200");
      await inDialog("Agregar").click();
    }
    await button("Guardar").click();
    await page.locator(".product-row", { hasText: name }).waitFor();
  }

  // Nothing special yet: the sale is the one of always
  await nav("Vender").click();
  await tile("Pan").click();
  await none(button(/^Precios:/), "There are no lists");
  await nav("Inicio").click();
  await button("Promociones").click();
  await text("se aplicará sola");
  await shot("170-empty");

  // 2 for 1 in bread, with what is missing said at once
  await button("Nueva promoción").click();
  await inDialog("Guardar").click();
  await text("Agrega al menos un producto.");
  await field("Nombre").fill("2x1 en pan");
  await field("Tipo").selectOption({ label: "2x1, 3x2…" });
  await field("Paga").fill("2");
  await inDialog("Agregar producto").click();
  await page.locator(".product-row", { hasText: "Pan" }).last().click();
  await inDialog("Guardar").click();
  await text("Tiene que ser menos");
  await field("Paga").fill("1");
  await shot("171-bundle");
  await checkTouch();
  await saved(() => inDialog("Guardar").click());
  await text("Lleva 2, paga 1 · Pan");

  // Buy cheese and get a cola, from the unit and not from the box
  await button("Nueva promoción").click();
  await field("Nombre").fill("Queso con cola");
  await field("Tipo").selectOption({ label: "Compra esto, llévate esto" });
  await field("Por cada").fill("1");
  await inDialog("Agregar producto").click();
  await page.locator(".product-row", { hasText: "Queso" }).last().click();
  await inDialog("Elegir qué se lleva").click();
  await page.locator(".product-row", { hasText: "Cola" }).last().click();
  await shot("172-choose");
  await dialog().getByRole("button", { name: /^Unidad/ }).click();
  await resize(390, 760);
  await shot("173-gift-phone");
  await checkTouch();
  await resize(1280, 800);
  await saved(() => inDialog("Guardar").click());
  await text("Por cada 1, lleva 1 × Cola gratis");

  // The whole sale, but another day
  await button("Nueva promoción").click();
  await field("Nombre").fill("Gran compra");
  await field("Tipo").selectOption({ label: "Descuento en el total" });
  await field("Compra mínima").fill("300");
  await field("Porcentaje").fill("10");
  const today = await page.evaluate(() => new Intl.DateTimeFormat("es", { weekday: "long" }).format(new Date()));
  await page.locator(".days button").evaluateAll((all, now) => all.find((one) => one.getAttribute("aria-label") !== now).click(), today);
  await saved(() => inDialog("Guardar").click());
  await text("Hoy no aplica");
  await page.locator(".sale-row", { hasText: "Gran compra" }).click();
  await dialog().getByRole("button", { name: today, exact: true }).click();
  await field(/^Hasta/).fill("2020-01-01");
  await field(/^Desde/).fill("2020-02-01");
  await inDialog("Guardar").click();
  await text("Revisa las fechas");
  await field(/^Hasta/).fill("");
  await saved(() => inDialog("Guardar").click());

  // Wholesale: everything 10% less, and cola at a written price
  await button("Listas de precios").click();
  await button("Nueva lista").click();
  await field("Nombre").fill("Mayoreo");
  await field(/^Menos que el precio normal/).fill("10");
  await saved(() => inDialog("Guardar").click());
  await text("10% menos");
  await shot("174-lists");
  await nav("Productos").click();
  await page.locator(".product-row", { hasText: "Cola" }).click();
  await button("Precio por cantidad y listas").click();
  await button("Agregar cantidad").click();
  await inDialog("Guardar").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  await button("Precio por cantidad y listas").click();
  await button("Agregar cantidad").click();
  await field(/^Desde \(/).fill("6");
  await inDialog("Guardar").click();
  await text("Escribe el precio así");
  await field("Precio de cada uno").fill("17");
  assert.equal(await field("Mayoreo · Caja").getAttribute("placeholder"), "180.00");
  await field("Mayoreo · Caja").fill("150");
  await shot("175-specials");
  await checkTouch();
  await saved(() => inDialog("Guardar").click());
  await nav("Inicio").click();
  await button("Clientes").click();
  await button("Nuevo cliente").first().click();
  await dialog().getByLabel("Nombre").fill("Ana");
  await field("Lista de precios").selectOption({ label: "Mayoreo" });
  await saved(() => inDialog("Guardar").click());

  // Selling: the bread that was waiting says what is missing
  await nav("Vender").click();
  await text("Falta 1 para «2x1 en pan»");
  await tile("Pan").click();
  await total("5.00");
  await tile("Queso").click();
  await text("Agrega 1 × Cola por «Queso con cola»");
  await shot("176-hint");
  // On a phone there is still room for the products of the sale
  await resize(390, 700);
  await page.locator(".ticket-bar").click();
  await shot("176-hint-phone");
  assert.ok((await page.locator(".ticket-lines").boundingBox()).height > 150, "No room for the lines");
  await page.locator(".ticket-close").click();
  await resize(1280, 800);
  await tile("Cola").click();
  await dialog().getByRole("button", { name: /^Unidad/ }).click();
  await total("85.00");
  await shot("177-promos");
  await crash();
  await total("85.00");
  await button("Cobrar").click();
  await dialog().getByLabel(/^Dinero inicial/).first().fill("100");
  await inDialog("Abrir turno").click();
  await button("Exacto").waitFor();
  await inDialog("Volver").click();
  await pay("2x1 en pan", "Queso con cola", "85.00");

  // By quantity: five at 20 and six at 17
  await tile("Cola").click();
  await dialog().getByRole("button", { name: /^Unidad/ }).click();
  await quantity("Cola", 5);
  await total("100.00");
  await line("Cola").getByRole("button", { name: /^Agregar/ }).or(line("Cola").locator(".quantity button").last()).first().click();
  await total("102.00");
  assert.match(await line("Cola").innerText(), /20\.00.*17\.00/s);
  // A discount by hand goes after, and stays while the sale changes
  await button("Descuento").click();
  await field("Porcentaje").fill("50");
  await button("Aplicar").click();
  await total("51.00");
  // The customer brings the list
  await button("Cliente y nota").click();
  await dialog().getByRole("button", { name: /^Ana/ }).click();
  await inDialog("Guardar").click();
  await button("Precios: Mayoreo").waitFor();
  await tile("Queso").locator("b", { hasText: "72.00" }).waitFor();
  await tile("Cola").click();
  await dialog().getByRole("button", { name: /Caja.*150\.00/ }).click();
  await total("126.00");
  await shot("178-wholesale");
  await button("Quitar el descuento").click();
  await total("252.00");
  // Chosen by hand
  await button("Precios: Mayoreo").click();
  await shot("179-choose-list");
  await inDialog("Precio normal").click();
  // 6 × 17 + 200, and from 300 there is 10% less
  await total("271.80");
  await text("Gran compra");
  await shot("180-total");
  await pay("Gran compra", "Cliente: Ana", "271.80");

  // The finished sale says it all, and a part of it goes back
  await nav("Ventas").click();
  await page.locator(".sale-row").first().click();
  await text("Gran compra");
  await shot("181-sale");
  await inDialog("Cancelar venta").click();
  await dialog().getByRole("button", { name: /^(Cancelar|Sí, cancelar)/ }).last().waitFor();
  await shot("182-cancel");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await nav("Inicio").click();
  await button("Promociones").click();
  await text("1 venta · C$ 30.20 de descuento");
  await shot("183-used");

  // In pause it stops at once; removed, the past stays
  await page.locator(".sale-row", { hasText: "2x1 en pan" }).click();
  await page.getByLabel(/^Activa/).uncheck();
  await saved(() => inDialog("Guardar").click());
  await text("En pausa");
  await page.locator(".sale-row", { hasText: "Queso con cola" }).click();
  await inDialog("Quitar promoción").click();
  await button("Quitar").last().click();
  await page.locator(".sale-row", { hasText: "Queso con cola" }).waitFor({ state: "detached" });
  await nav("Vender").click();
  await tile("Pan").click();
  await tile("Pan").click();
  await total("10.00");
  await none(page.locator(".ticket-hint"), "It is in pause");

  // Hidden, everything is sold at the usual price
  await nav("Ajustes").click();
  await saved(() => page.getByRole("checkbox", { name: /^Promociones y otros precios/ }).click());
  await nav("Inicio").click();
  await button("Reportes").waitFor();
  await none(button("Promociones"), "It is off");
  await nav("Vender").click();
  await none(button(/^Precios:/), "It is off");
  await total("10.00");
  assert.deepEqual(program.problems, []);
});
