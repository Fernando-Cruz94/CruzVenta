// Walks through stock, presentations, counting and the camera in the real Windows program.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { button, check, checkTouch, close, crash, data, field, launch, page, resize, shot } from "./desktop-app.mjs";
import { film } from "./fake-camera.mjs";

const [UNIT, BOX, NEW] = ["7501055363056", "7501055300075", "7441029500011"];
const text = (value) => page.getByText(value, { exact: true }).first().waitFor();
const tile = (name) => page.locator(".tile", { hasText: name });
const total = (value) => page.locator(".ticket-total b", { hasText: value }).waitFor();
const row = (name) => page.locator(".product-row", { hasText: name });
const stockOf = (name) => {
  const db = new DatabaseSync(join(data, "data", "cruzventa.db"), { readOnly: true });
  try { return db.prepare(`SELECT SUM(quantity) AS sum FROM stock_movements WHERE product_id = (SELECT id FROM products WHERE name = ?)`).get(name).sum / 1000; } finally { db.close(); }
};

await check("Stock check", async () => {
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await button("Empezar").click();
  await text("Todavía no hay productos");

  // A product with stock, a minimum and a box
  await button("Productos").click();
  await button("Nuevo producto").click();
  await field("Nombre").fill("Gaseosa");
  await field("Costo (opcional)").fill("15");
  await field("Precio").fill("20");
  await field("Código (opcional)").fill(UNIT);
  await page.getByLabel("Llevar existencias").check();
  await field("¿Cuántas hay ahora?").fill("mucho");
  await field("Avisar cuando queden (opcional)").fill("6");
  await button("Nueva presentación").click();
  await button("Agregar").click();
  await text("Escribe un nombre.");
  await field("Nombre").last().fill("Caja");
  await field("Contiene (Unidad)").fill("24");
  await field("Precio").last().fill("430");
  await text("Ganas C$ 70.00");
  await field("Código (opcional)").last().fill(BOX);
  await checkTouch();
  await shot("40-presentation");
  await button("Agregar").click();
  await page.locator(".list-row", { hasText: "Caja (24)" }).waitFor();
  await button("Guardar").click();
  await text("Escribe una cantidad. Por ejemplo: 12");
  await field("¿Cuántas hay ahora?").fill("50");
  await shot("41-product-stock");
  await button("Guardar").click();
  await row("Hay 50").waitFor();

  // One sold by weight, and a service that has no stock
  await button("Nuevo producto").click();
  await field("Nombre").fill("Frijol");
  await field("Precio").fill("30");
  await field("Se vende por").selectOption("lb");
  await page.getByLabel("Llevar existencias").check();
  await field("¿Cuántas hay ahora?").fill("2.5");
  await button("Guardar").click();
  await row("Hay 2.5 lb").waitFor();
  await button("Nuevo producto").click();
  await field("Nombre").fill("Recarga");
  await field("Precio").fill("50");
  await button("Guardar").click();
  await row("Recarga").waitFor();

  // Selling: the box and the unit share one stock
  await button("Vender").click();
  await tile("Gaseosa").click();
  await text("¿Cómo se vende?");
  await shot("42-choose");
  await page.getByRole("button", { name: /^Caja \(24\)/ }).click();
  await field("Buscar por nombre o código").fill(UNIT);
  await field("Buscar por nombre o código").press("Enter");
  await total("C$ 450.00");
  await tile("Frijol").click();
  await button("Cambiar cantidad: Frijol, 1").click();
  await field("Cantidad (Libra)").fill("0.75");
  await button("Guardar").click();
  await total("C$ 472.50");
  await button("Agregar uno: Gaseosa · Caja").click();
  await total("C$ 902.50");
  await tile("Gaseosa").click();
  await page.getByRole("button", { name: /^Unidad/ }).click();
  await total("C$ 922.50");
  assert.equal(await page.getByText("En inventario").count(), 0);
  await button("Agregar uno: Gaseosa").click();
  await page.getByText("En inventario: 50").first().waitFor();
  await shot("43-short");
  await button("Cobrar").click();
  await button("Abrir turno").click();
  await button("Exacto").click();
  await button("Terminar venta").click();
  await text("Venta terminada");
  await page.waitForTimeout(750);
  await button("Nueva venta").click();
  await tile("Agotado (-1)").waitFor();
  await tile("Hay 1.75 lb").waitFor();
  assert.equal(stockOf("Gaseosa"), -1);
  await button("Ventas").click();
  await page.locator(".sale-row").first().click();
  await text("Venta n.º 1");
  await page.getByText("Gaseosa · Caja").waitFor();
  await button("Cerrar").click();

  // Goods arrive in boxes and loose units
  await button("Inventario").click();
  await text("Por acabarse (1)");
  await button("Llegó mercancía").click();
  await field("Buscar por nombre o código").last().fill("gas");
  await row("Gaseosa").click();
  await button("Guardar").click();
  await page.getByText("Escribe una cantidad. Por ejemplo: 12").first().waitFor();
  await field("Caja (24)").fill("2");
  await field("Unidad").fill("3");
  await text("Hay -1. Quedarán 50.");
  await shot("44-arrived");
  await button("Guardar").click();
  await text("Elige el producto").catch(() => {});
  await row("Hay 50").waitFor();
  await button("Cancelar").click();
  // The house takes two, and one breaks
  await button("Consumo de la casa").click();
  await row("Gaseosa").click();
  await field("Unidad").fill("2");
  await button("Guardar").click();
  await row("Hay 48").waitFor();
  await button("Cancelar").click();
  await button("Merma").click();
  await row("Gaseosa").click();
  await field("Unidad").fill("1");
  await field("Motivo").selectOption("other");
  await button("Guardar").click();
  await text("Escribe para qué fue.");
  await field("Nota").fill("Se reventó");
  await button("Guardar").click();
  await row("Hay 47").waitFor();
  await button("Cancelar").click();
  await page.getByText(/Merma · Otro · .* · Se reventó/).waitFor();
  await text("Nada por ahora. Aquí aparecen los productos agotados o que llegan a su mínimo.");
  await shot("45-stock");
  assert.equal(stockOf("Gaseosa"), 47);

  // Waste of something without stock: first what there is, then what was lost
  await button("Productos").click();
  await button("Nuevo producto").click();
  await field("Nombre").fill("Vela");
  await field("Precio").fill("3");
  await button("Guardar").click();
  await button("Inventario").click();
  await button("Merma").click();
  await row("Vela").click();
  await field("¿Cuántas hay ahora?").fill("9");
  await button("Guardar").click();
  await field("Cantidad").fill("4");
  await text("Hay 9. Quedarán 5.");
  await button("Guardar").click();
  await row("Hay 5").waitFor();
  await button("Cancelar").click();
  assert.equal(stockOf("Vela"), 5);
  await button("Productos").click();
  await row("Vela").click();
  await button("Quitar producto").click();
  await button("Quitar").click();
  await row("Vela").waitFor({ state: "detached" });
  await button("Inventario").click();

  // Counting, with a power cut in the middle and one product that had no stock
  await button("Contar").click();
  await page.getByLabel("Incluir productos que todavía no llevan existencias").check();
  await button("Empezar a contar").click();
  await page.getByText("0 de 3 contados").waitFor();
  await page.locator(".sale-row", { hasText: "Frijol" }).click();
  await field("¿Cuántas hay? (Libra)").fill("1.5");
  await button("Guardar y seguir").click();
  await field("Caja (24)").fill("1");
  await field("Unidad").fill("20");
  await shot("46-count");
  await button("Guardar y seguir").click();
  await page.getByRole("heading", { name: "Recarga" }).waitFor();
  await crash();
  await button("Inventario").click();
  await page.getByText("Conteo sin terminar: 2 de 3").waitFor();
  await button("Seguir contando").click();
  await page.getByText("2 de 3 contados").waitFor();
  await button("Revisar diferencias").click();
  await page.getByText("Debía haber 47. Contaste 44.").waitFor();
  await page.getByText("Debía haber 1.75 lb. Contaste 1.5 lb.").waitFor();
  assert.equal(stockOf("Gaseosa"), 47);
  await shot("47-review");
  await button("Terminar conteo").click();
  await button("Llegó mercancía").waitFor();
  assert.equal(stockOf("Gaseosa"), 44);
  assert.equal(stockOf("Frijol"), 1.5);

  // The history of one product, from its form
  await button("Productos").click();
  await row("Gaseosa").click();
  await button("Ver y mover existencias").click();
  await page.getByText("Quedaron 44").waitFor();
  await page.getByText("Venta n.º 1").first().waitFor();
  await page.getByText("Existencias iniciales").waitFor();
  await shot("48-history");
  await button("Corregir cantidad").click();
  await field("Unidad").fill("5");
  await button("Guardar").last().click();
  await page.locator(".amount-box", { hasText: "Hay 5" }).waitFor();
  await button("Cerrar").last().click();
  await page.locator(".group", { hasText: "Hay 5" }).waitFor();
  await button("Cerrar").click();
  // The same code cannot belong to two things
  await button("Nuevo producto").click();
  await field("Nombre").fill("Otra");
  await field("Precio").fill("1");
  await field("Código (opcional)").fill(BOX);
  await button("Guardar").click();
  await text("Otro producto ya tiene este código.");
  await close();

  // The camera reads a unit, a box and a code nobody knows
  const movie = join(data, "codes.y4m");
  await film(movie, [UNIT, BOX, NEW]);
  await launch({ film: movie });
  await button("Leer código con la cámara").click();
  await text("Agregado: Gaseosa");
  await shot("49-scanner");
  await text("Agregado: Gaseosa · Caja");
  await page.getByText("Ese código no está en tus productos.").waitFor({ timeout: 15_000 });
  await total("C$ 450.00");
  await page.getByText(NEW).waitFor();
  await field("Nombre").fill("Galleta");
  await field("Precio").fill("10");
  await button("Guardar y agregar").click();
  await total("C$ 460.00");
  // The camera is off once its window closes
  await button("Productos").click();
  await button("Leer código con la cámara").click();
  await page.locator("form h2", { hasText: "Editar producto" }).waitFor({ timeout: 15_000 });

  await button("Cerrar").click();
  for (const [width, height, name] of [[1024, 768, "tablet"], [420, 800, "narrow"]]) {
    await resize(width, height);
    await button("Inventario").click();
    await page.getByText("Últimos movimientos").waitFor();
    await shot(`50-stock-${name}`);
    await checkTouch();
    await button("Vender").click();
    await tile("Gaseosa").waitFor();
    await shot(`51-sell-${name}`);
    await button("Productos").click();
    await row("Gaseosa").click();
    await field("Precio").waitFor();
    await page.getByText("Nueva presentación").scrollIntoViewIfNeeded();
    await shot(`52-product-${name}`);
    await checkTouch();
    await button("Cerrar").click();
  }
  await resize(1280, 800);
  await button("Ajustes").click();
  await button("Oscuro").click();
  await button("English").click();
  await button("Stock").click();
  await page.getByText("Latest movements").waitFor();
  await shot("53-stock-dark-english");
});
