// Promotions, lists of prices and prices by quantity in the Android app, with real taps.
// With CRUZVENTA_OLD_APK it starts in the version before and updates it in place, with a sale half made.
import assert from "node:assert/strict";
import { adb, apk, back, button, check, field, install, open, page, pkg, problems, shell, shot, tap, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const saved = async (work) => { await work(); await page.locator(".toast", { hasText: "Guardado" }).waitFor(); await page.locator(".toast").waitFor({ state: "detached" }); };
const nav = (name) => page.locator(".nav").getByRole("button", { name, exact: true });
const tile = (name) => page.locator(".tile", { hasText: name });
const row = (name) => page.locator(".product-row", { hasText: name }).last();
const total = (value) => page.locator(".ticket-total b", { hasText: value }).waitFor();

await check("Android prices check", async () => {
  const old = process.env.CRUZVENTA_OLD_APK;
  await install(old ?? apk);
  await open();
  await field("Nombre del negocio").fill("Pulpería");
  await field("Moneda principal").selectOption("NIO");
  await tap(button("Empezar"));
  await nav("Productos").waitFor();
  await tap(nav("Productos"));
  for (const [name, price] of [["Cola", "20"], ["Pan", "5"]]) {
    await tap(button("Nuevo producto"));
    await field("Nombre").fill(name);
    await field("Precio").fill(price);
    await tap(button("Guardar"));
    await row(name).waitFor();
  }
  await tap(nav("Vender"));
  await tap(tile("Pan"));
  await total("5.00");
  if (old) {
    await wait(500);
    adb("install", "-r", apk);
    await wait(1000);
    await open();
    await total("5.00");
    assert.match(shell(`run-as ${pkg} ls databases`), /cruzventa-before-v\d+-from-v\d+-/);
  }

  await tap(nav("Inicio"));
  await tap(button("Promociones"));
  await tap(button("Nueva promoción"));
  await field("Nombre").fill("2x1 en pan");
  await field("Tipo").selectOption({ label: "2x1, 3x2…" });
  await tap(inDialog("Agregar producto"));
  await tap(row("Pan"));
  await inDialog("Agregar producto").waitFor();
  await shot("p-bundle");
  await dialog().getByText("¿Cuándo?").scrollIntoViewIfNeeded();
  const today = await page.evaluate(() => new Intl.DateTimeFormat("es", { weekday: "long" }).format(new Date()));
  await tap(dialog().getByRole("button", { name: today, exact: true }));
  await shot("p-days");
  await saved(() => tap(inDialog("Guardar")));
  await text("Lleva 2, paga 1 · Pan");
  await text("Activa hoy");
  await shot("p-list");
  await tap(button("Listas de precios"));
  await tap(button("Nueva lista"));
  await field("Nombre").fill("Mayoreo");
  await field(/^Menos que el precio normal/).fill("10");
  await saved(() => tap(inDialog("Guardar")));

  await tap(nav("Productos"));
  await tap(row("Cola"));
  await tap(button("Precio por cantidad y listas"));
  await tap(inDialog("Agregar cantidad"));
  await field(/^Desde \(/).fill("3");
  await field("Precio de cada uno").fill("17");
  await shot("p-specials");
  await saved(() => tap(inDialog("Guardar")));
  await back();
  await page.getByText("Editar producto").waitFor({ state: "detached" });

  // One more bread, and three colas at the price by quantity
  await tap(nav("Vender"));
  await text("Falta 1 para «2x1 en pan»");
  await shot("p-hint");
  await tap(tile("Pan"));
  await total("5.00");
  for (let n = 0; n < 3; n++) await tap(tile("Cola"));
  await total("56.00");
  // Closed at once by the system, the sale is the same
  await wait(400);
  shell(`am force-stop ${pkg}`);
  await wait(800);
  await open();
  await total("56.00");
  await shot("p-sale");
  await tap(button("Precios: Precio normal"));
  await tap(inDialog("Mayoreo"));
  await button("Precios: Mayoreo").waitFor();
  await page.locator(".ticket-total b", { hasText: "56.00" }).waitFor();
  await tap(button("Cobrar"));
  await dialog().getByLabel(/^Dinero inicial/).first().fill("100");
  await tap(inDialog("Abrir turno"));
  await tap(button("Exacto"));
  await tap(button("Terminar venta"));
  await tap(button("Ver ticket"));
  await page.locator(".ticket-paper img").waitFor();
  const ticket = await page.locator(".ticket-paper img").getAttribute("alt");
  for (const one of ["2x1 en pan", "3 × C$ 17.00", "Total: C$ 56.00"]) assert.ok(ticket.includes(one), `${one} in ${ticket}`);
  await shot("p-ticket");
  await tap(inDialog("Cerrar"));
  await wait(800);
  await tap(button("Nueva venta"));

  // Cancelled, the promotion does not count it any more
  await tap(nav("Ventas"));
  await tap(page.locator(".sale-row").first());
  await text("Mayoreo");
  await shot("p-sold");
  await tap(inDialog("Cancelar venta"));
  await wait(400);
  await field("Motivo").selectOption({ index: 1 }).catch(() => {});
  await tap(dialog().locator("form button.danger, form button.primary, .actions .button.danger").last());
  await text("Venta cancelada");
  await tap(inDialog("Cerrar"));
  await tap(nav("Inicio"));
  await tap(button("Promociones"));
  await text("Lleva 2, paga 1 · Pan");
  assert.equal(await page.getByText("1 venta ·").count(), 0);
  assert.deepEqual(problems, []);
});
