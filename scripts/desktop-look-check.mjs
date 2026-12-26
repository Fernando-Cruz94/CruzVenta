// Prepares two different shops of two countries only with the settings: templates, logo, color, language and parts of the program.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import * as program from "./desktop-app.mjs";
const { button, check, checkTouch, close, crash, data, field, launch, resize, shot } = program;
const page = new Proxy({}, { get: (_, key) => (typeof program.page[key] === "function" ? program.page[key].bind(program.page) : program.page[key]) });

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const none = async (locator, why) => assert.equal(await locator.count(), 0, why);
const pin = async (digits) => { await page.locator(".pin").last().waitFor(); await page.keyboard.type(digits); await page.keyboard.press("Enter"); };
const option = (name) => page.getByRole("checkbox", { name: new RegExp(`^${name}`) });
const saved = async (work) => { await work(); await page.locator(".toast", { hasText: "Guardado" }).waitFor(); await page.locator(".toast").waitFor({ state: "detached" }); };
/** The box changes once it is saved, so its state is checked after that. */
const turn = async (name, on) => { await saved(() => option(name).click()); assert.equal(await option(name).isChecked(), on, name); };
const primary = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--primary").trim());
/** A wide drawing with nothing behind it, like many logos. */
const drawing = async () => Buffer.from((await page.evaluate(() => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 900, height: 400 });
  const context = canvas.getContext("2d");
  context.fillStyle = "#0b6459";
  context.beginPath(); context.arc(200, 200, 160, 0, 7); context.fill();
  context.font = "bold 170px sans-serif"; context.fillText("Sol", 420, 260);
  return canvas.toDataURL("image/png");
})).split(",")[1], "base64");

await check("Look check", async () => {
  // A grocery store in Nicaragua, with the template
  await field(/^País/).selectOption({ label: "Nicaragua" });
  await field(/^Tipo de negocio/).selectOption({ label: "Pulpería o abarrotes" });
  assert.equal(await field("Moneda principal").inputValue(), "NIO");
  assert.equal(await field("Segunda moneda").inputValue(), "USD");
  await text("Impuesto IVA de 15%");
  await text("Apagado por ahora: Clientes");
  await shot("150-setup");
  await checkTouch();
  await resize(390, 760);
  await shot("151-setup-phone");
  await resize(1280, 800);
  await field("Nombre del negocio").fill("Pulpería El Sol");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  await text("Todavía no hay productos");
  await none(button("Cliente y nota"), "Customers are off");
  await button("Productos").click();
  await button("Nuevo producto").click();
  await field("Nombre").fill("Cola");
  await field("Precio").fill("15");
  await field("Categoría", { exact: true }).selectOption({ label: "Bebidas" });
  await field("Impuesto", { exact: true }).selectOption({ label: "IVA" });
  await page.getByLabel(/^Llevar existencias/).check();
  await field("¿Cuántas hay ahora?").fill("5");
  await button("Guardar").click();
  await page.locator(".product-row", { hasText: "Hay 5" }).waitFor();
  await shot("152-products");

  // Logo and color
  await button("Ajustes").click();
  await page.locator('input[type="file"]').first().setInputFiles({ name: "no.png", mimeType: "image/png", buffer: Buffer.from("no") });
  await page.locator(".toast button").click();
  assert.equal(program.problems.length, 1);
  program.problems.length = 0;
  await saved(async () => page.locator('input[type="file"]').first().setInputFiles({ name: "sol.png", mimeType: "image/png", buffer: await drawing() }));
  await page.locator(".nav-brand img").waitFor();
  await saved(() => button("Turquesa").click());
  assert.equal(await primary(), "#0b6459");
  await page.locator(".segments", { hasText: "Turquesa" }).scrollIntoViewIfNeeded();
  await shot("153-look");
  await checkTouch();
  await page.waitForTimeout(300);
  await crash();
  await page.locator(".nav-brand img").waitFor();
  assert.equal(await primary(), "#0b6459");

  // Without what this shop does not use
  await button("Ajustes").click();
  for (const name of ["Inventario", "Compras y gastos", "Tarjeta y transferencia", "Excel"]) await turn(name, false);
  await option("Inventario").scrollIntoViewIfNeeded();
  await shot("154-modules");
  await none(button("Inventario"), "Stock is off");
  await button("Inicio").click();
  await button("Reportes").waitFor();
  for (const name of ["Compras y gastos", "Clientes", "Excel"]) await none(button(name), name);
  await none(page.getByText("Por acabarse"), "Stock is off");
  await shot("155-home-simple");
  await button("Productos").click();
  await page.locator(".product-row", { hasText: "Cola" }).click();
  await none(page.getByLabel(/^Llevar existencias/), "Stock is off");
  await field("Precio").fill("16");
  await button("Guardar").click();
  await none(page.getByText("Hay 5"), "Stock is off");
  await button("Vender").click();
  await page.locator(".tile", { hasText: "Cola" }).click();
  await shot("156-sell-simple");
  await button("Cobrar").click();
  await field("Dinero inicial en Córdoba").fill("100");
  await field("Dinero inicial en Dólar estadounidense").or(dialog().getByLabel(/^Dinero inicial en D/)).first().fill("0");
  await inDialog("Abrir turno").click();
  await button("Exacto").waitFor();
  await none(button("Tarjeta"), "Only cash");
  await shot("157-pay-simple");
  await button("Exacto").click();
  await button("Terminar venta").click();
  await button("Ver ticket").click();
  await page.locator(".ticket-paper img").waitFor();
  await shot("158-ticket-logo");
  await inDialog("Cerrar").click();
  await page.waitForTimeout(750);
  await button("Nueva venta").click();

  // Turned on again, everything is there and right
  await button("Ajustes").click();
  for (const name of ["Inventario", "Compras y gastos", "Clientes", "Tarjeta y transferencia", "Excel"]) await turn(name, true);
  await button("Productos").click();
  await page.locator(".product-row", { hasText: "Hay 4" }).waitFor();
  await button("Vender").click();
  await button("Cliente y nota").waitFor();

  // Every color, light and dark
  await button("Ajustes").click();
  for (const [theme, name] of [["Oscuro", "dark"], ["Claro", "light"]]) {
    await button(theme).click();
    const colors = new Set();
    for (const color of ["Azul marino", "Azul", "Turquesa", "Verde", "Vino", "Naranja", "Morado", "Gris"]) {
      const now = page.locator(".segments").getByRole("button", { name: color, exact: true });
      if ((await now.getAttribute("aria-pressed")) !== "true") await saved(() => now.click());
      colors.add(await primary());
    }
    assert.equal(colors.size, 8);
    await saved(() => page.locator(".segments").getByRole("button", { name: name === "dark" ? "Naranja" : "Vino", exact: true }).click());
    await button("Vender").click();
    await page.locator(".tile", { hasText: "Cola" }).click();
    await shot(`159-sell-${name}`);
    await button("Ajustes").click();
  }

  // The PIN screen, and a cashier who cannot touch any of this
  await button("Activar PIN").click();
  await dialog().getByLabel("Nombre", { exact: true }).fill("Ana");
  await field("PIN").fill("1111");
  await field("Repite el PIN").fill("1111");
  await button("Activar PIN").last().click();
  await page.locator("dialog input[type=checkbox]").check();
  await inDialog("Listo").click();
  await page.locator(".who:visible").click();
  await page.locator(".lock img").waitFor();
  await shot("160-lock");
  await pin("1111");
  await page.locator(".lock").waitFor({ state: "detached" });
  await saved(() => button("Quitar logo").click());
  await none(page.locator(".nav-brand img"), "No logo");
  await text("CruzVenta");

  // The second shop: another country, another kind and another language
  await close();
  rmSync(join(data, "data"), { recursive: true, force: true, maxRetries: 5 });
  await launch();
  await button("English").click();
  await text("Set up your business").catch(() => page.getByRole("button", { name: "Start" }).waitFor());
  await field(/^Country/).selectOption({ label: "Peru" });
  await field(/^Kind of business/).selectOption({ label: "Clothes and shoes" });
  await text("IGV tax of 18%");
  assert.equal(await field("Main currency").inputValue(), "PEN");
  await shot("161-setup-english");
  await field(/^(Business name|Name of the business)/).fill("Andina");
  await page.locator("form button.primary").click();
  await page.locator(".nav").waitFor();
  await button("Products").click();
  await button("New product").click();
  await field("Category", { exact: true }).selectOption({ label: "Shoes" });
  await field("Tax", { exact: true }).selectOption({ label: "IGV" });
  await field("Name").fill("Boots");
  await field("Price").fill("120");
  await button("Save").click();
  await page.locator(".product-row", { hasText: "S/ 120.00" }).waitFor();
  await button("Stock").waitFor();
  await crash();
  await button("Sell").waitFor();
});
