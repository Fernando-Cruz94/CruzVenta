// Variants, combos, dates that expire, labels and the catalog, from the owner who writes them to the PDF that comes out.
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { readBarcodes } from "zxing-wasm/reader";
import * as program from "./desktop-app.mjs";
const { button, check, checkTouch, crash, data, field, resize, shot } = program;
const page = new Proxy({}, { get: (_, key) => (typeof program.page[key] === "function" ? program.page[key].bind(program.page) : program.page[key]) });

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const none = async (locator, why) => assert.equal(await locator.count(), 0, why);
const saved = async (work) => { await work(); await page.locator(".toast", { hasText: "Guardado" }).waitFor(); await page.locator(".toast").waitFor({ state: "detached" }); };
const nav = (name) => page.locator(".nav").getByRole("button", { name, exact: true });
const tile = (name) => page.locator(".tile", { hasText: name });
const row = (name) => page.locator(".product-row", { hasText: name }).last();
const pick = (name) => page.locator("dialog .product-row", { hasText: name }).last().click();
const total = (value) => page.locator(".ticket-total b", { hasText: value }).waitFor();
const line = (name) => page.locator(".ticket-line", { hasText: name });
const day = (move) => page.evaluate((n) => { const d = new Date(); d.setDate(d.getDate() + n); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((v) => String(v).padStart(2, "0")).join("-"); }, move);
async function pay() {
  await button("Cobrar").click();
  await button("Exacto").click();
  await button("Terminar venta").click();
  await page.waitForTimeout(750);
  await button("Nueva venta").click();
}
async function product(name, price, stock) {
  await button("Nuevo producto").click();
  await field("Nombre").fill(name);
  await field("Precio").fill(price);
  if (stock) {
    await page.getByLabel(/^Llevar existencias/).check();
    await field("¿Cuántas hay ahora?").fill(stock);
  }
}
/** Saves the PDF without the window of Windows, which nothing here can touch. */
async function savePdf(name) {
  const path = join(data, name);
  await program.app.evaluate(({ dialog: windows }, file) => { windows.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, path);
  await button("Guardar PDF").and(page.locator(":visible")).click();
  await text("PDF guardado");
  assert.ok(existsSync(path), "The PDF was not saved");
  return path;
}
/** Shows the PDF as a reader does and reads its bar codes. */
async function readPdf(path, shown) {
  const png = await program.app.evaluate(async ({ BrowserWindow }, url) => {
    const window = new BrowserWindow({ width: 1700, height: 2300, show: false, webPreferences: { plugins: true, offscreen: true } });
    await window.loadURL(url);
    await new Promise((done) => setTimeout(done, 2500));
    const image = (await window.webContents.capturePage()).toPNG().toString("base64");
    window.destroy();
    return image;
  }, `file:///${path.replaceAll("\\", "/")}#toolbar=0&navpanes=0&zoom=200`);
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(process.argv[2] ?? data, `${shown}.png`), Buffer.from(png, "base64"));
  return (await readBarcodes(new Uint8Array(Buffer.from(png, "base64")), { formats: ["EAN13", "Code128"], maxNumberOfSymbols: 255, tryHarder: true })).map((one) => one.text);
}

await check("Variety check", async () => {
  await field("Nombre del negocio").fill("Boutique");
  await field("Moneda principal").selectOption("NIO");
  await button("Empezar").click();
  await nav("Productos").click();
  await product("Café", "15", "10");
  await saved(() => button("Guardar").click());
  await product("Pan", "7", "8");
  await field(/^Código/).fill("PAN-1");
  await saved(() => button("Guardar").click());

  // From a new product, sizes and colors in one go
  await product("Camisa", "250", "4");
  await field(/^Código/).fill("7501031311309");
  await button("Agregar tallas o colores").click();
  await dialog().getByLabel("¿Cuáles?", { exact: true }).fill("S, M, L");
  await dialog().getByLabel(/^¿Cuáles\? \(/).fill("Rojo, Azul");
  await field("¿Cuál es el que ya tienes?").selectOption({ label: "M · Rojo" });
  await text("Serán 6 productos");
  await shot("190-variants");
  await checkTouch();
  await resize(390, 760);
  await shot("190-variants-phone");
  await resize(1280, 800);
  await inDialog("Guardar").click();
  await page.locator("dialog .sale-row", { hasText: "M · Rojo" }).getByText("7501031311309 · Hay 4").waitFor();
  assert.equal(await page.locator("dialog .sale-row").count(), 6);
  await page.locator(".toast").waitFor({ state: "detached" });
  await shot("191-group");
  // One more, a new price for all, and one with its own
  await inDialog("Agregar más").click();
  await dialog().getByLabel("Talla").fill("XL");
  await saved(() => inDialog("Agregar").click());
  assert.equal(await page.locator("dialog .sale-row").count(), 8);
  await inDialog("Cambiar todas").click();
  await dialog().getByLabel("Nombre").fill("Camisa lisa");
  await dialog().getByLabel(/^Precio para todas/).fill("260");
  await saved(() => inDialog("Guardar").click());
  await dialog().locator(".sale-row", { hasText: "XL · Azul" }).click();
  assert.equal(await field("Nombre").inputValue(), "Camisa lisa · XL · Azul");
  await field("Precio").fill("300");
  await shot("192-variant-form");
  await saved(() => button("Guardar").click());
  await row("Camisa lisa").getByText("8 opciones").waitFor();
  await row("Camisa lisa").getByText("Desde C$ 260.00").waitFor();
  await text("3 productos");

  // A combo, with what cannot go in it
  await product("Desayuno", "20");
  await button("Armar un combo").click();
  await pick("Café");
  await inDialog("Agregar producto al combo").click();
  await pick("Pan");
  await dialog().getByLabel("Cantidad").last().fill("2");
  await text("El cliente ahorra C$ 9.00.");
  await dialog().getByLabel("Cantidad").last().fill("1.5");
  await inDialog("Guardar").click();
  await text("Escribe un número entero");
  await dialog().getByLabel("Cantidad").last().fill("2");
  await shot("193-combo");
  await checkTouch();
  await resize(390, 760);
  await shot("193-combo-phone");
  await resize(1280, 800);
  await saved(() => inDialog("Guardar").click());
  await row("Desayuno").getByText("Combo").waitFor();
  await row("Desayuno").click();
  await text("Qué lleva este combo");
  await none(page.getByLabel(/^Llevar existencias/), "A combo has no stock of its own");
  await shot("194-combo-form");
  await row("Pan").click();
  await button("Quitar producto").click();
  await dialog().getByRole("button", { name: "Quitar", exact: true }).click();
  await text("Este producto está en un combo");
  await page.locator(".toast button").click();

  // Selling them
  await nav("Vender").click();
  await tile("Desayuno").getByText("Hay 4").waitFor();
  await tile("Camisa lisa").getByText("Desde C$ 260.00").waitFor();
  await shot("195-tiles");
  await tile("Camisa lisa").click();
  await shot("196-choose");
  await checkTouch();
  await dialog().getByRole("button", { name: /^M · Rojo/ }).click();
  await total("260.00");
  await tile("Desayuno").click();
  await total("280.00");
  await tile("Pan").click();
  await line("Desayuno").locator(".quantity button").last().click();
  await line("Desayuno").locator(".quantity button").last().click();
  await none(page.locator(".ticket-line .loss"), "There are 8 and it takes 7");
  await line("Desayuno").locator(".quantity button").last().click();
  await line("Desayuno").getByText("Pan: En inventario: 8").waitFor();
  await line("Pan").getByText("En inventario: 8", { exact: true }).waitFor();
  await shot("197-short");
  await crash();
  await total("347.00");
  await line("Desayuno").getByText("Pan: En inventario: 8").waitFor();
  await line("Desayuno").locator(".quantity button").first().click();
  await button("Cobrar").click();
  await dialog().getByLabel(/^Dinero inicial/).first().fill("100");
  await inDialog("Abrir turno").click();
  await button("Exacto").waitFor();
  await inDialog("Volver").click();
  await pay();
  await tile("Pan").getByText("Hay 1", { exact: true }).waitFor();
  await tile("Café").getByText("Hay 7").waitFor();
  await tile("Desayuno").getByText("Agotado").waitFor();
  // The sale says what it took, and giving it back returns it
  await nav("Ventas").click();
  await page.locator(".sale-row").first().click();
  await text("3 × Café + 6 × Pan");
  await shot("198-sale");
  await inDialog("Cancelar venta").click();
  await shot("199-cancel");
  await dialog().locator("form button.danger, form button.primary").last().click();
  await text("Venta cancelada");
  await page.keyboard.press("Escape");
  await nav("Vender").click();
  await tile("Pan").getByText("Hay 8").waitFor();
  await tile("Desayuno").getByText("Hay 4").waitFor();

  // Dates: with what arrives, by hand, and what is already expired
  await nav("Inventario").click();
  await button("Llegó mercancía").click();
  await none(page.locator("dialog .product-row", { hasText: "Desayuno" }), "A combo does not arrive");
  await pick("Pan");
  await field("Cantidad").fill("5");
  await field(/^Fecha de vencimiento/).fill(await day(3));
  await shot("200-received");
  await saved(() => inDialog("Guardar").click());
  await inDialog("Cancelar").click();
  await nav("Inicio").click();
  await text("Por vencer: 1");
  await button("Vencimientos").click();
  await page.locator(".sale-row", { hasText: "Pan" }).waitFor();
  await button("Anotar una fecha").click();
  await pick("Café");
  await text("Sin fecha: 10");
  await inDialog("Anotar una fecha").click();
  await inDialog("Guardar").click();
  await text("Elige una fecha.");
  await field("Fecha de vencimiento").fill(await day(-2));
  await field("Cantidad").fill("11");
  await inDialog("Guardar").click();
  await page.locator('dialog [aria-invalid="true"]').waitFor();
  await field("Cantidad").fill("2");
  await saved(() => inDialog("Guardar").click());
  await text("Sin fecha: 8");
  await shot("201-dates");
  await checkTouch();
  await inDialog("Cerrar").click();
  await shot("202-expiry");
  await nav("Vender").click();
  await tile("Café").click();
  await line("Café").getByText("Vencido en inventario: 2").waitFor();
  await shot("203-expired-line");
  await nav("Inicio").click();
  await text("Productos vencidos: 1 · Por vencer: 1");
  await shot("204-home");
  await button("Vencimientos").click();
  await page.locator(".sale-row", { hasText: "Café" }).click();
  await dialog().getByRole("button", { name: /^Corregir|^Editar/ }).first().click();
  await field("Cantidad").fill("3");
  await saved(() => inDialog("Guardar").click());
  await dialog().getByRole("button", { name: /^Sacar del inventario/ }).click();
  await text("¿Sacar 3 de Café?");
  await saved(() => dialog().getByRole("button", { name: "Sacar del inventario", exact: true }).click());
  await text("Sin fecha: 7");
  await inDialog("Cerrar").click();
  await text("No hay nada vencido.");
  await resize(390, 760);
  await shot("205-expiry-phone");
  await resize(1280, 800);

  // Labels: the codes that were missing, and what the sheet really says
  await nav("Productos").click();
  await row("Camisa lisa").click();
  await inDialog("Imprimir etiquetas").click();
  await text("7 no tienen código.");
  await button("Agregar producto").click();
  await pick("Pan");
  await button("Crear códigos").click();
  await saved(() => dialog().getByRole("button", { name: "Crear códigos", exact: true }).click());
  await none(page.getByText(/no tienen código/), "They have one now");
  const codes = (await page.locator(".label-row small").allInnerTexts()).map((one) => one.trim());
  assert.equal(new Set(codes).size, 9);
  await field("Etiquetas de Pan").fill("3");
  await text("Etiquetas: 11 · Hojas: 1");
  await button("Pequeña (48 por hoja)").click();
  await field("Empezar en la etiqueta").fill("49");
  await text("Escribe un número de 1 a 48.");
  await field("Empezar en la etiqueta").fill("40");
  await text("Etiquetas: 11 · Hojas: 2");
  await button("Mediana (24 por hoja)").click();
  await page.waitForTimeout(400);
  await shot("206-labels");
  await checkTouch();
  const labels = await savePdf("labels.pdf");
  assert.deepEqual(new Set(await readPdf(labels, "207-labels-pdf")), new Set(codes), "Not every code of the sheet can be read");
  await button("Pequeña (48 por hoja)").click();
  assert.deepEqual(new Set(await readPdf(await savePdf("small.pdf"), "207-small-pdf")), new Set(codes), "Not every small code can be read");
  await resize(390, 760);
  await shot("208-labels-phone");
  await resize(1280, 800);

  // The catalog
  await button("Catálogo").click();
  await text("Productos: 4 · Páginas: 1");
  await shot("209-catalog");
  await none(page.getByText("Mayoreo"), "There are no lists");
  const catalog = readFileSync(await savePdf("catalog.pdf"));
  assert.equal(catalog.subarray(0, 5).toString(), "%PDF-");
  await readPdf(join(data, "catalog.pdf"), "210-catalog-pdf");
  // Taking the prices off, the one with prices cannot be sent any more
  const sendable = await page.evaluate(() => {
    const save = [...document.querySelectorAll("button")].find((one) => one.textContent === "Guardar PDF" && one.offsetParent);
    [...document.querySelectorAll("label")].find((one) => one.textContent === "Con precios").querySelector("input").click();
    return save.getAttribute("aria-disabled");
  });
  assert.equal(sendable, "true", "The catalog before could be sent");
  await page.locator('button[aria-disabled="false"]', { hasText: "Guardar PDF" }).and(page.locator(":visible")).waitFor();
  await button("Etiquetas").click();
  await text("Hojas: 1");

  // More sold of one size than what all of them have: the others are still there
  await nav("Vender").click();
  await tile("Camisa lisa").click();
  await dialog().getByRole("button", { name: /Agotado/ }).first().click();
  for (let n = 0; n < 14; n++) await line("Camisa lisa").last().locator(".quantity button").last().click();
  await pay();
  await tile("Camisa lisa").locator(".loss").waitFor();
  await nav("Inicio").click();
  await button("Etiquetas y catálogo").click();
  await button("Catálogo").click();
  await text("Productos: 4 · Páginas: 1");

  // In the dark, and without those parts
  await nav("Ajustes").click();
  await field("Tema").selectOption({ label: "Oscuro" }).catch(() => button("Oscuro").click());
  await nav("Inicio").click();
  await button("Etiquetas y catálogo").click();
  await shot("211-dark");
  await nav("Ajustes").click();
  for (const name of [/^Vencimientos/, /^Variantes y combos/, /^Etiquetas y catálogo/]) await saved(() => page.getByRole("checkbox", { name }).click());
  await nav("Inicio").click();
  await button("Reportes").waitFor();
  await none(button("Vencimientos"), "It is off");
  await none(button("Etiquetas y catálogo"), "It is off");
  await nav("Productos").click();
  await row("Pan").click();
  await none(button("Agregar tallas o colores"), "It is off");
  // What was made keeps working
  await nav("Vender").click();
  await tile("Camisa lisa").click();
  await dialog().getByRole("button", { name: /^M · Rojo/ }).click();
  await line("Camisa lisa · M · Rojo").waitFor();
  assert.deepEqual(program.problems, []);
});
