// Layaways, orders, quotes and points in the Android app, with real taps.
// With CRUZVENTA_OLD_APK it starts in the version before and updates it in place, with a sale half made.
import assert from "node:assert/strict";
import { adb, apk, back, button, check, field, install, open, page, pkg, problems, shell, shot, tap, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).and(page.locator(":visible")).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const toast = async (value) => { await page.locator(".toast", { hasText: value }).waitFor(); await page.locator(".toast").waitFor({ state: "detached" }); };
const saved = async (work) => { await work(); await toast("Guardado"); };
const nav = (name) => page.locator(".nav").getByRole("button", { name, exact: true });
const tile = (name) => page.locator(".tile", { hasText: name });
const total = (value) => page.locator(".ticket-total b", { hasText: value }).waitFor();
const detail = (name, value) => dialog().locator(".detail-row", { hasText: name }).filter({ hasText: value }).first().waitFor();
const order = (name) => page.locator(".sale-row", { hasText: name });

await check("Android orders check", async () => {
  const old = process.env.CRUZVENTA_OLD_APK;
  await install(old ?? apk);
  await open();
  await field("Nombre del negocio").fill("Mueblería");
  await field("Moneda principal").selectOption("NIO");
  await tap(button("Empezar"));
  await nav("Productos").waitFor();
  await tap(nav("Productos"));
  await tap(button("Nuevo producto"));
  await field("Nombre").fill("Mesa");
  await field("Precio").fill("400");
  await page.getByLabel(/^Llevar existencias/).check();
  await field("¿Cuántas hay ahora?").fill("3");
  await saved(() => tap(button("Guardar")));
  await tap(nav("Vender"));
  await tap(tile("Mesa"));
  await total("400.00");
  if (old) {
    await wait(500);
    adb("install", "-r", apk);
    await wait(1000);
    await open();
    await total("400.00");
    assert.match(shell(`run-as ${pkg} ls databases`), /cruzventa-before-v\d+-from-v\d+-/);
  }

  // A layaway for a new customer
  await tap(button("Guardar para después"));
  await tap(inDialog("Apartado"));
  await tap(inDialog("Nuevo cliente"));
  await dialog().getByLabel("Nombre").fill("Ana Pérez");
  await tap(inDialog("Guardar"));
  await dialog().getByText("Ana Pérez").waitFor();
  await toast("Guardado");
  await dialog().getByLabel(/^Último día para pagar/).fill("2026-01-15");
  await shot("o-form");
  await tap(inDialog("Guardar"));
  await dialog().getByRole("heading", { name: "Apartado n.º 1" }).waitFor();
  await toast("Los precios quedan");
  await tap(inDialog("Recibir abono"));
  await dialog().getByLabel(/^Dinero inicial/).first().fill("100");
  await tap(inDialog("Abrir turno"));
  await dialog().getByLabel("¿Cuánto recibes?").fill("150");
  await shot("o-advance");
  await saved(() => tap(inDialog("Recibir abono")));
  await detail("Falta", "250.00");
  await shot("o-layaway");
  // Closed at once by the system, the money and the product are where they were
  shell(`am force-stop ${pkg}`);
  await wait(800);
  await open();
  await tile("Mesa").getByText("Hay 2").waitFor();
  await tap(nav("Inicio"));
  await text("Apartados con la fecha vencida: 1");
  await tap(page.locator(".notice", { hasText: "Apartados" }).getByRole("button"));
  await order("Apartado n.º 1 · Ana Pérez").getByText("Falta C$ 250.00").waitFor();
  await shot("o-list");
  await tap(order("Apartado n.º 1"));
  await tap(inDialog("Ver y compartir"));
  await dialog().getByRole("img", { name: /Apartado n.º 1.*Falta: C\$ 250.00/ }).waitFor();
  await shot("o-paper");
  await tap(inDialog("Compartir imagen"));
  await wait(3000);
  assert.match(shell("dumpsys activity activities"), /ResumedActivity[^\n]*(ChooserActivity|ResolverActivity|intentresolver)/);
  await back();
  await wait(800);
  await back();
  await tap(inDialog("Cobrar y entregar"));
  await tap(button("Exacto"));
  await tap(button("Terminar venta"));
  await wait(800);
  await tap(inDialog("Cerrar"));
  await text(/^Se entregó el/);
  await tap(inDialog("Cerrar"));

  // Points: the rule, what is earned and what is used
  await back();
  await tap(button("Clientes"));
  await tap(button("Puntos"));
  await dialog().getByLabel("Un punto por cada compra de").fill("10");
  await dialog().getByLabel("Cada punto vale").fill("0.50");
  await text("el 5%");
  await saved(() => tap(inDialog("Guardar")));
  await tap(order("Ana Pérez"));
  await tap(inDialog("Ver puntos"));
  await tap(inDialog("Corregir puntos"));
  await dialog().getByLabel("¿Cuántos tiene?").fill("20");
  await saved(() => tap(inDialog("Guardar")));
  await shot("o-points");
  await back();
  await back();
  await tap(nav("Vender"));
  await tap(tile("Mesa"));
  await tap(page.locator(".ticket .sale-info", { hasText: "Cliente y nota" }));
  await tap(dialog().getByRole("button", { name: /^Ana Pérez/ }));
  await tap(inDialog("Guardar"));
  await tap(button("Usar puntos: 20 (C$ 10.00)"));
  await tap(inDialog("Usar puntos"));
  await total("390.00");
  await shot("o-sell");
  await tap(button("Cobrar"));
  await tap(button("Exacto"));
  await tap(button("Terminar venta"));
  await text("Ana Pérez ganó puntos: 39");
  await shot("o-earned");
  await wait(800);
  await tap(button("Nueva venta"));

  // An order that is cancelled gives the money back and frees the product
  await tap(tile("Mesa"));
  await tap(button("Guardar para después"));
  await tap(inDialog("Pedido"));
  await tap(dialog().getByRole("button", { name: /^Ana Pérez/ }));
  await tap(inDialog("Guardar"));
  await dialog().getByRole("heading", { name: "Pedido n.º 2" }).waitFor();
  await toast("Los precios quedan");
  await tap(inDialog("Recibir abono"));
  await tap(inDialog("Todo lo que falta"));
  await saved(() => tap(inDialog("Recibir abono")));
  await text("Pagado completo");
  await tap(inDialog("Cancelar pedido"));
  await text("Devuelve al cliente");
  await tap(inDialog("Cancelar pedido"));
  await text(/^Se canceló el/);
  await tap(inDialog("Cerrar"));
  await tile("Mesa").getByText("Hay 1", { exact: true }).waitFor();
  assert.deepEqual(problems, []);
});
