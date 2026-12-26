// Variants, combos, dates that expire, labels and the catalog in the Android app, with real taps.
// With CRUZVENTA_OLD_APK it starts in the version before and updates it in place, with a sale half made.
import assert from "node:assert/strict";
import { adb, apk, back, button, check, field, install, open, page, pkg, problems, shell, shot, tap, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const saved = async (work) => { await work(); await page.locator(".toast", { hasText: "Guardado" }).waitFor(); await page.locator(".toast").waitFor({ state: "detached" }); };
const nav = (name) => page.locator(".nav").getByRole("button", { name, exact: true });
const tile = (name) => page.locator(".tile", { hasText: name });
const row = (name) => page.locator(".products-list .product-row", { hasText: name });
const pick = (name) => tap(page.locator("dialog .product-row", { hasText: name }));
const total = (value) => page.locator(".ticket-total b", { hasText: value }).waitFor();
const seen = (name) => tap(button(name).and(page.locator(":visible")));
const cachedPdf = (name) => adb("exec-out", `run-as ${pkg} cat 'cache/tickets/${name}'`);

await check("Android variety check", async () => {
  const old = process.env.CRUZVENTA_OLD_APK;
  await install(old ?? apk);
  await open();
  await field("Nombre del negocio").fill("Boutique");
  await field("Moneda principal").selectOption("NIO");
  await tap(button("Empezar"));
  await nav("Productos").waitFor();
  await tap(nav("Productos"));
  for (const [name, price, stock] of [["Pan", "7", "8"], ["Camisa", "250", "4"]]) {
    await tap(button("Nuevo producto"));
    await field("Nombre").fill(name);
    await field("Precio").fill(price);
    await page.getByLabel(/^Llevar existencias/).check();
    await field("¿Cuántas hay ahora?").fill(stock);
    await saved(() => tap(button("Guardar")));
  }
  await tap(nav("Vender"));
  await tap(tile("Pan"));
  await total("7.00");
  if (old) {
    await wait(500);
    adb("install", "-r", apk);
    await wait(1000);
    await open();
    await total("7.00");
    assert.match(shell(`run-as ${pkg} ls databases`), /cruzventa-before-v\d+-from-v\d+-/);
  }

  // Sizes from a product that was already there
  await tap(nav("Productos"));
  await tap(row("Camisa"));
  await tap(button("Agregar tallas o colores"));
  await dialog().getByLabel("¿Cuáles?", { exact: true }).fill("S, M");
  await dialog().getByLabel(/^¿Cuáles\? \(/).fill("Rojo, Azul");
  await field("¿Cuál es el que ya tienes?").selectOption({ label: "M · Rojo" });
  await shot("v-variants");
  await saved(() => tap(inDialog("Guardar")));
  assert.equal(await page.locator("dialog .sale-row").count(), 4);
  await dialog().locator(".sale-row", { hasText: "M · Rojo" }).getByText("Hay 4").waitFor();
  await shot("v-group");
  await tap(inDialog("Cerrar"));
  await row("Camisa").getByText("4 opciones").waitFor();

  // A combo
  await tap(button("Nuevo producto"));
  await field("Nombre").fill("Docena chica");
  await field("Precio").fill("18");
  await tap(button("Armar un combo"));
  await pick("Pan");
  await dialog().getByLabel("Cantidad").fill("3");
  await text("El cliente ahorra C$ 3.00.");
  await shot("v-combo");
  await saved(() => tap(inDialog("Guardar")));

  await tap(nav("Vender"));
  await tap(tile("Camisa"));
  await shot("v-choose");
  await tap(dialog().getByRole("button", { name: /^M · Rojo/ }));
  await tap(tile("Docena chica"));
  await total("275.00");
  // Closed at once by the system, the sale is the same
  await wait(400);
  shell(`am force-stop ${pkg}`);
  await wait(800);
  await open();
  await total("275.00");
  await tap(button("Cobrar"));
  await dialog().getByLabel(/^Dinero inicial/).first().fill("100");
  await tap(inDialog("Abrir turno"));
  await tap(button("Exacto"));
  await tap(button("Terminar venta"));
  await wait(800);
  await tap(button("Nueva venta"));
  await tile("Pan").getByText("Hay 4").waitFor();
  await tile("Docena chica").getByText("Hay 1").waitFor();
  await tile("Camisa").getByText("Hay 3").waitFor();
  await shot("v-tiles");

  // Something that already expired
  await tap(nav("Inicio"));
  await tap(button("Vencimientos"));
  await tap(button("Anotar una fecha"));
  await pick("Pan");
  await tap(inDialog("Anotar una fecha"));
  await field("Fecha de vencimiento").fill("2026-01-15");
  await field("Cantidad").fill("2");
  await saved(() => tap(inDialog("Guardar")));
  await shot("v-dates");
  await tap(dialog().getByRole("button", { name: /^Sacar del inventario/ }));
  await saved(() => tap(dialog().getByRole("button", { name: "Sacar del inventario", exact: true })));
  await text("Sin fecha: 2");
  await tap(inDialog("Cerrar"));
  await text("No hay nada vencido.");
  await shot("v-expiry");

  // Labels, saved codes and the PDF that goes out
  await tap(nav("Productos"));
  await tap(row("Camisa"));
  await tap(inDialog("Imprimir etiquetas"));
  await tap(button("Crear códigos"));
  await saved(() => tap(dialog().getByRole("button", { name: "Crear códigos", exact: true })));
  await text("Etiquetas: 4 · Hojas: 1");
  await wait(500);
  await shot("v-labels");
  await seen("Compartir PDF");
  await wait(3000);
  assert.match(shell("dumpsys activity activities"), /ResumedActivity[^\n]*(ChooserActivity|ResolverActivity|intentresolver)/);
  await shot("v-share");
  await back();
  await wait(800);
  assert.equal(cachedPdf("Etiquetas Boutique.pdf").subarray(0, 8).toString(), "%PDF-1.4");
  await tap(button("Catálogo"));
  // Two breads are left and the combo has three, so it is not there
  await text("Productos: 2 · Páginas: 1");
  await shot("v-catalog");
  await seen("Compartir PDF");
  await wait(3000);
  await back();
  await wait(800);
  assert.equal(cachedPdf("Catálogo Boutique.pdf").subarray(0, 8).toString(), "%PDF-1.4");
  await back();
  await text("Ventas de hoy");
  assert.deepEqual(problems, []);
});
