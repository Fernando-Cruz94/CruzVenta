// Walks through the real Windows program with made-up data and a throwaway folder.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import electronPath from "electron";
import { _electron } from "playwright-core";

const data = mkdtempSync(join(tmpdir(), "cruzventa-check-"));
const shots = resolve(process.argv[2] ?? join(tmpdir(), "cruzventa-shots"));
mkdirSync(shots, { recursive: true });
const packaged = process.env.CRUZVENTA_EXE;
const problems = [];
let app;
let page;

async function launch() {
  app = await _electron.launch({
    executablePath: packaged ?? electronPath, args: packaged ? [] : [resolve("apps/desktop")],
    env: { ...process.env, CRUZVENTA_DATA_DIR: data },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
  page.on("pageerror", (error) => problems.push(String(error)));
}
const resize = (width, height) => app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
const button = (name) => page.getByRole("button", { name, exact: true });
const field = (name) => page.getByLabel(name, { exact: true });
const row = (name) => page.locator(".product-row", { hasText: name });
async function shot(name) {
  await page.waitForTimeout(180);
  const wide = await page.evaluate(() => [...document.querySelectorAll(".main *, dialog *")]
    .filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).overflowX === "visible" && getComputedStyle(e).display !== "inline")
    .map((e) => `${e.tagName}.${e.className}`));
  assert.deepEqual(wide, [], `Something does not fit in ${name}`);
  await page.screenshot({ path: join(shots, `${name}.png`) });
}
async function add(name, price, { cost, code, category, tax } = {}) {
  await button("Nuevo producto").click();
  await field("Nombre").fill(name);
  await field(/^Precio/).fill(price);
  if (cost) await field(/^Costo/).fill(cost);
  if (code) await field(/^Código/).fill(code);
  if (category) await field("Categoría", { exact: true }).selectOption({ label: category });
  if (tax) await field("Impuesto", { exact: true }).selectOption({ label: tax });
  await button("Guardar").click();
}

try {
  await launch();
  // First setup
  await button("Empezar").click();
  await page.getByText("Escribe un nombre.").waitFor();
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("VES");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("4000.5");
  await field("Tipo de cambio").blur();
  assert.equal(await field("Tipo de cambio").inputValue(), "4,000.50");
  await field("Moneda principal").selectOption("NIO");
  assert.equal(await field("Tipo de cambio").inputValue(), "");
  await field("Tipo de cambio").fill("36,60");
  await button("Empezar").click();
  await page.getByText("Escribe un número mayor que cero. Por ejemplo: 36.50").waitFor();
  await field("Tipo de cambio").fill("36.60");
  await shot("01-setup");
  await button("Empezar").click();
  await page.getByText("Todavía no hay productos").waitFor();
  await shot("02-empty");

  // Tax
  await button("Ajustes").click();
  await button("Agregar").click();
  await field("Nombre del impuesto").fill("IVA");
  await field("Porcentaje").fill("15");
  await button("Guardar").last().click();
  await page.getByText("IVA, 15%").waitFor();
  await button("Productos").click();

  // Categories
  for (const name of ["Granos", "Bebidas", "Limpieza"]) {
    await button("Organizar").click();
    await button("Nueva categoría").click();
    await field("Nombre de la categoría").fill(name);
    if (name === "Granos") await shot("03-category");
    await button("Guardar").click();
    await button("Cerrar").click();
  }

  // Products
  await add("Arroz, 1 lb", "22.00", { cost: "17", code: "750100", category: "Granos" });
  await row("Arroz").waitFor();
  await add("Azúcar, 1 lb", "17", { cost: "13.5", category: "Granos" });
  await add("Gaseosa, 600 ml", "25", { cost: "19", category: "Bebidas", tax: "IVA" });
  await add("Cloro, 1 L", "30", { cost: "32", category: "Limpieza" });
  await row("Cloro").getByText("Pierdes C$ 2.00").waitFor();
  await row("Gaseosa").getByText("Ganas C$ 2.74").waitFor();
  await add("Repetido", "1,50", { code: "750100" });
  await page.getByText("Escribe el precio así: 12.50").waitFor();
  await field(/^Precio/).fill("1.50");
  await button("Guardar").click();
  await page.getByText("Otro producto ya tiene este código.").waitFor();
  await button("Cerrar").click();
  await button("Seguir editando").click();
  assert.equal(await field("Nombre").inputValue(), "Repetido");
  await button("Ajustes").click();
  await button("Salir sin guardar").click();
  await button("Productos").click();
  assert.equal(await page.locator(".product-row").count(), 4);

  // Photo, and a double tap that must save only once
  await button("Nuevo producto").click();
  await field("Nombre").fill("Jabón de ropa");
  await field(/^Precio/).fill("28");
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 1000; c.height = 1600;
    const x = c.getContext("2d"); x.fillStyle = "#4aa889"; x.fillRect(0, 0, 1000, 1600); x.fillStyle = "#fff"; x.fillRect(200, 100, 600, 1400);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.locator('input[type="file"]').first().setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("no") });
  await page.getByText("No se pudo leer esa foto").waitFor();
  problems.length = 0; // The bad photo is logged on purpose.
  await page.locator(".toast button").click();
  await page.locator('input[type="file"]').first().setInputFiles({ name: "soap.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.locator(".photo.big img").waitFor();
  const [frame, picture] = await Promise.all([".photo.big", ".photo.big img"].map((s) => page.locator(s).boundingBox()));
  assert.ok(picture.height <= frame.height + 1 && picture.width <= frame.width + 1, "The photo is cut");
  await shot("04-photo");
  await button("Guardar").dblclick();
  await row("Jabón").locator("img").waitFor();
  assert.equal(await row("Jabón").count(), 1);

  // Search and filter
  await field("Buscar por nombre o código").fill("azuc");
  await page.getByText("1 producto", { exact: true }).waitFor();
  await field("Buscar por nombre o código").fill("7501");
  await row("Arroz").waitFor();
  await field("Buscar por nombre o código").fill("zzz");
  await page.getByText("Ningún producto coincide").waitFor();
  await field("Buscar por nombre o código").fill("");
  await button("Granos").click();
  await page.getByText("2 productos").waitFor();
  await button("Todo").click();
  await row("Gaseosa").click();
  await page.getByText("De ese precio, C$ 3.26 es impuesto.").waitFor();
  await shot("05-products");
  await field(/^Costo/).fill("23");
  await page.getByText("Pierdes en cada uno").waitFor();
  await button("Guardar").click();
  await row("Gaseosa").getByText("Pierdes C$ 1.26").waitFor();

  // Settings: the main currency changes only after a yes, and prices keep their number
  const changeCurrency = async (code, rate, answer) => {
    await button("Ajustes").click();
    await field("Moneda principal").selectOption(code);
    await field("Tipo de cambio").fill(rate);
    await button("Guardar").click();
    await page.getByText("No se convierten").waitFor();
    if (code === "HNL") await shot("05b-currency");
    await button(answer).click();
  };
  await changeCurrency("HNL", "24.5", "Cancelar");
  await button("Guardar").click();
  await button("Cambiar moneda").click();
  await page.getByText("Guardado", { exact: true }).waitFor();
  await button("Productos").click();
  await row("Arroz").getByText("L 22.00", { exact: true }).waitFor();
  await changeCurrency("NIO", "36.60", "Cambiar moneda");
  await button("Productos").click();
  await row("Arroz").getByText("C$ 22.00", { exact: true }).waitFor();

  // A tax in use is protected
  await button("Ajustes").click();
  await button("Quitar: IVA").click();
  await button("Quitar").last().click();
  await page.getByText("Hay productos con este impuesto").waitFor();
  await page.locator(".toast button").click();
  await button("Oscuro").click();
  await shot("06-settings-dark");
  await button("English").click();
  await page.getByRole("heading", { name: "Settings" }).waitFor();
  await button("Products").click();
  await row("Arroz").click();
  await shot("07-products-dark-en");

  // Everything survives a sudden end of the program
  const closed = app.waitForEvent("close");
  process.kill(await app.evaluate(() => process.pid), "SIGKILL");
  await closed;
  await new Promise((done) => setTimeout(done, 500));
  await launch();
  await page.getByText("5 products").waitFor();
  await row("Jabón").locator("img").waitFor();
  await button("Settings").click();
  await button("Español").click();
  await button("Claro").click();
  await button("Productos").click();

  // Small and touch sizes
  await resize(800, 1180);
  await shot("08-tablet-portrait");
  await resize(420, 800);
  await shot("09-narrow");
  await row("Arroz").click();
  await shot("10-narrow-form");
  await button("Quitar producto").click();
  await button("Quitar", { exact: true }).last().click();
  await page.getByText("4 productos").waitFor();
  const small = await page.evaluate(() => [...document.querySelectorAll("button, input:not([hidden]), select")]
    .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 40 && e.type !== "checkbox").map((e) => e.outerHTML.slice(0, 90)));
  assert.deepEqual(small, [], "Too small for a finger");

  await app.close();
  app = null;
  const db = new DatabaseSync(join(data, "data", "cruzventa.db"), { readOnly: true });
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(db.prepare("SELECT price FROM products WHERE name LIKE 'Gaseosa%'").get().price, 2500);
  const photo = db.prepare("SELECT length(data) AS size FROM product_photos").get().size;
  assert.ok(photo < 80_000, `Photo is too big: ${photo}`);
  db.close();
  assert.deepEqual(problems, []);
  console.log(`Desktop check passed. Screenshots: ${shots}`);
} catch (error) {
  await page?.screenshot({ path: join(shots, "failure.png") }).catch(() => {});
  console.error(error, problems);
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  rmSync(data, { recursive: true, force: true });
}
