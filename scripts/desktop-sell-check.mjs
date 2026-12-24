// Walks through selling and charging in the real Windows program.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { button, check, checkTouch, close, crash, data, field, launch, page, resize, shot } from "./desktop-app.mjs";

const tile = (name) => page.locator(".tile", { hasText: name });
const total = (text) => page.locator(".ticket-total b", { hasText: text }).waitFor();
const change = (text) => page.locator(".change-box b", { hasText: text }).waitFor();

await check("Selling check", async () => {
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  await page.getByText("Todavía no hay productos").waitFor();
  await close();
  const seed = new DatabaseSync(join(data, "data", "cruzventa.db"));
  for (const [id, category, name, color] of [["g", "Granos", "Arroz, 1 lb", "clay"], ["b", "Bebidas", "Gaseosa, 600 ml", "blue"], ["l", "Limpieza", "Cloro, 1 L", "teal"]]) {
    const [price, code] = { g: [2200, "750100"], b: [2500, null], l: [3000, null] }[id];
    seed.prepare(`INSERT INTO categories VALUES (?, ?, ?, 'x', 'x', NULL, 'd')`).run(id, category, color);
    seed.prepare(`INSERT INTO products (id, name, name_search, code, category_id, cost, price, created_at, updated_at, device_id)
      VALUES (?, ?, ?, ?, ?, 0, ?, 'x', 'x', 'd')`).run(id, name, name.toLowerCase(), code, id, price);
  }
  seed.close();
  await launch();

  await button("Cobrar").click({ force: true });
  await page.getByText("Agrega un producto antes de cobrar.").waitFor();
  for (let n = 0; n < 5; n++) await tile("Arroz").click({ delay: 0 });
  await tile("Gaseosa").click();
  await total("C$ 135.00");
  await button("Quitar uno: Arroz, 1 lb").click();
  await button("Cambiar cantidad: Arroz, 1 lb, 4").click();
  await field("Cantidad").fill("1.5");
  await button("Guardar").click();
  await page.getByText("Escribe un número entero de 1 a 9999.").waitFor();
  await field("Cantidad").fill("3");
  await button("Guardar").click();
  await total("C$ 91.00");
  await button("Precio libre").click();
  await button("Agregar a la venta").click();
  await page.getByText("Escribe un precio mayor que cero.").waitFor();
  await field("Precio").fill("15");
  await field("¿Qué es? (opcional)").fill("Hielo");
  await button("Agregar a la venta").click();
  await total("C$ 106.00");
  await button("Descartar").waitFor();
  await shot("08-sell");

  // Another customer, a product created on the way, and Enter in the search
  await button("Abrir otra venta").click();
  await total("C$ 0.00");
  await field("Buscar por nombre o código").fill("Vela");
  await button("Crear “Vela”").click();
  await field("Precio").fill("5.25");
  await button("Guardar y agregar").click();
  await total("C$ 5.25");
  await field("Buscar por nombre o código").fill("750100");
  await field("Buscar por nombre o código").press("Enter");
  await total("C$ 27.25");
  assert.equal(await field("Buscar por nombre o código").inputValue(), "");

  // A sudden end keeps both sales
  await crash();
  await total("C$ 27.25");
  await button("Venta 1").click();
  await total("C$ 106.00");

  // Without a shift nothing is charged: it is opened on the way
  await button("Cobrar").click();
  await page.getByText("Para cobrar, primero abre un turno.").waitFor();
  await button("Abrir turno").click();
  // Paying in dollars, with change in each currency
  await page.getByText("US$ 2.90 a C$ 36.60").waitFor();
  await button("Terminar venta").click();
  await page.getByText("Falta dinero.").waitFor();
  await button("Sumar C$ 100.00").click();
  await page.locator(".amount-box b", { hasText: "C$ 6.00" }).waitFor();
  await button("Dólar").first().click();
  await button("Sumar US$ 5.00").click();
  await change("C$ 77.00");
  await button("Dólar").last().click();
  await change("US$ 2.10");
  await button("Córdoba").last().click();
  await shot("09-pay");
  await resize(1024, 600);
  await shot("09b-pay-low");
  await resize(1280, 800);
  await button("Terminar venta").dblclick();
  await page.getByText("Venta n.º 1. Total: C$ 106.00. Recibido: US$ 5.00.").waitFor();
  await page.waitForTimeout(900);
  await change("C$ 77.00"); // The double tap did not hide it.
  await shot("10-done");
  await button("Nueva venta").click();
  await total("C$ 0.00");

  // Cash rounding, typed amount and the Enter key
  await button("Ajustes").click();
  await field("Redondeo del efectivo (opcional)").selectOption({ label: "C$ 0.50" });
  await button("Guardar").click();
  await page.getByText("Guardado", { exact: true }).waitFor();
  await button("Vender").click();
  await button("Venta 2").click();
  await button("Cobrar").click();
  await page.getByText("Redondeado. Antes: C$ 27.25").waitFor();
  await field(/^Recibido/).fill("40");
  await change("C$ 12.50");
  await field(/^Recibido/).press("Enter");
  await page.getByText("Venta n.º 2.").waitFor();
  await page.waitForTimeout(800);
  await button("Nueva venta").click();
  await tile("Cloro").click();
  await button("Descartar").click();
  await button("Descartar").last().click();
  await total("C$ 0.00");
  await button("Ventas").click();
  await page.getByText("2 ventas").waitFor();
  await page.locator(".sale-row", { hasText: "n.º 2" }).click();
  await page.locator(".detail-row", { hasText: "Redondeo" }).getByText("C$ 0.25").waitFor();
  await shot("11-sale");
  await button("Cerrar").click();
  await shot("11b-sales");

  // Selling on small screens
  await button("Vender").click();
  await tile("Arroz").click();
  await resize(800, 1180);
  await shot("12-sell-portrait");
  await resize(420, 800);
  await shot("13-sell-narrow");
  await page.locator(".ticket-bar").click();
  await shot("14-ticket-narrow");
  await button("Cobrar").click();
  await shot("15-pay-narrow");
  await button("Volver").click();
  await checkTouch();

  await close();
  const db = new DatabaseSync(join(data, "data", "cruzventa.db"), { readOnly: true });
  assert.deepEqual(db.prepare("SELECT number, total, rounding FROM sales ORDER BY number").all().map((r) => ({ ...r })),
    [{ number: 1, total: 10600, rounding: 0 }, { number: 2, total: 2725, rounding: 25 }]);
  assert.deepEqual(db.prepare("SELECT currency, SUM(CASE kind WHEN 'received' THEN amount ELSE -amount END) AS cash FROM payments GROUP BY currency ORDER BY currency").all().map((r) => ({ ...r })),
    [{ currency: "NIO", cash: 4000 - 1250 - 7700 }, { currency: "USD", cash: 500 }]);
  db.close();
});
