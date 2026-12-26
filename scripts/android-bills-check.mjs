// Purchases, expenses, debts and the real profit in the Android app, with real taps.
// With CRUZVENTA_OLD_APK it starts in the version before and updates it in place.
import assert from "node:assert/strict";
import { adb, apk, back, button, check, field, install, open, page, pkg, row, shell, shot, tap, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const inField = (name) => dialog().getByLabel(name, { exact: true });
const box = (value) => page.locator(".amount-box", { hasText: value }).last().waitFor();
const figure = (title, amount) => page.locator(".figure", { hasText: title }).getByText(amount, { exact: true }).waitFor();
const detail = (title, amount) => page.locator(".detail-row", { hasText: title }).getByText(amount, { exact: true }).first().waitFor();
const closed = () => page.locator("dialog").waitFor({ state: "detached" });

await check("Android bills check", async () => {
  const old = process.env.CRUZVENTA_OLD_APK;
  await install(old ?? apk);
  await open();
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  await tap(button("Productos"));
  await tap(button("Nuevo producto"));
  await field("Nombre").fill("Cola");
  await field("Costo (opcional)").fill("10");
  await field("Precio").fill("15");
  await tap(page.getByLabel(/^Llevar existencias/));
  await field("¿Cuántas hay ahora?").fill("5");
  await tap(button("Guardar"));
  await row("Cola").waitFor();
  await tap(button("Caja"));
  await tap(button("Abrir turno"));
  await field("Dinero inicial en Córdoba").fill("500");
  await tap(inDialog("Abrir turno"));
  await text("Turno n.º 1");
  if (old) {
    // Before, an expense was only money that came out of the drawer
    await tap(button("Salida"));
    await field("Motivo").selectOption({ label: "Gasto de la tienda" });
    await inField("Cantidad").fill("20");
    await tap(inDialog("Guardar"));
    await closed();
    adb("install", "-r", apk);
    await wait(1000);
    await open();
    await button("Inicio").waitFor();
    assert.match(shell(`run-as ${pkg} ls databases`), /cruzventa-before-v\d+-from-v\d+-/);
    await tap(button("Inicio"));
    await tap(button("Reportes"));
    await figure("Ganancia real", "-C$ 20.00");
    await tap(button("Volver"));
  }

  // A purchase half written survives closing the app
  await tap(button("Inventario"));
  await tap(button("Anotar compra"));
  await tap(button("Nuevo"));
  await inField("Nombre").fill("Distribuidora Ñandú");
  await tap(inDialog("Guardar"));
  await closed();
  await tap(button("Agregar producto"));
  await tap(dialog().locator(".product-row", { hasText: "Cola" }));
  await inField("Cantidad (Unidad)").fill("20");
  await inField("Costo de cada uno").fill("12");
  assert.equal(await inField("Costo de todo").inputValue(), "240.00");
  await shot("b-line");
  await tap(inDialog("Agregar"));
  await tap(inDialog("Cerrar"));
  await box("C$ 240.00");
  await wait(500);
  shell(`am force-stop ${pkg}`);
  await wait(800);
  await open();
  await tap(button("Inicio"));
  await tap(button("Compras y gastos"));
  await tap(button("Seguir"));
  await box("C$ 240.00");
  await field("¿Cuánto pagas ahora?").fill("100");
  await text("Quedas debiendo C$ 140.00.");
  await shot("b-purchase");
  await tap(button("Guardar compra"));
  await text("Estos productos subieron de costo");
  await detail("Con el precio de C$ 15.00 te quedan", "C$ 3.00");
  await shot("b-raises");
  await tap(page.getByText("Cambiar el precio a C$ 18.00"));
  await tap(button("Cambiar precios"));
  await closed();

  // The back button of the device closes the bill, not the app
  await tap(button("Por pagar"));
  await box("C$ 140.00");
  await tap(page.locator(".sale-row", { hasText: "Distribuidora Ñandú" }));
  await inDialog("Pagar").waitFor();
  await back();
  await closed();
  await tap(page.locator(".sale-row", { hasText: "Distribuidora Ñandú" }));
  await tap(inDialog("Pagar"));
  await tap(inDialog("Guardar pago"));
  await detail("Queda por pagar", "Pagado");
  await shot("b-bill");
  await tap(inDialog("Cerrar"));
  await text("No debes nada.");

  await tap(button("Gastos"));
  await tap(button("Nuevo gasto"));
  await inField("¿En qué se gastó?").selectOption("rent");
  await inField("Cantidad").fill("30");
  await shot("b-expense");
  await tap(inDialog("Guardar"));
  await page.locator(".sale-row", { hasText: "Alquiler" }).waitFor();
  await tap(button("Vender"));
  await tap(page.locator(".tile", { hasText: "Cola" }));
  await tap(button("Cobrar"));
  await field(/^Recibido/).fill("18");
  await tap(button("Terminar venta"));
  await text("Venta terminada");
  await wait(800);
  await tap(button("Nueva venta"));

  // 6 of profit minus 30 (and the 20 from before)
  await tap(button("Inicio"));
  await shot("b-home");
  await tap(button("Reportes"));
  await figure("Ganancia real", old ? "-C$ 44.00" : "-C$ 24.00");
  await shot("b-report");
  await back();

  // 500 - 100 - 140 - 30 + 18 = 248 (228 with the expense from before)
  await tap(button("Caja"));
  await tap(button("Hacer corte"));
  await field("Otras monedas o billetes").first().fill(old ? "228" : "248");
  await tap(button("Terminar corte"));
  await tap(button("Sí, terminar"));
  await text("Corte terminado");
  assert.ok(await dialog().getByText("Cuadra").count() >= 1);
  assert.equal(await dialog().getByText(/^(Falta|Sobra)/).count(), 0);
  await tap(inDialog("Cerrar"));
  shell("wm size 1080x2400; wm density 420; settings put system user_rotation 0");
  await wait(1500);
  await tap(button("Inicio"));
  await tap(button("Compras y gastos"));
  await tap(page.locator(".sale-row", { hasText: "Distribuidora Ñandú" }));
  await shot("b-phone-bill");
});
