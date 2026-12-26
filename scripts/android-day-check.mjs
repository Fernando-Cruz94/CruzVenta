// Cards, combined payments, tickets sent and saved, returns, the count and the reports in the Android app, with real taps.
// With CRUZVENTA_OLD_APK it starts in the version before and updates it in place.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { adb, apk, back, button, check, field, folder, install, open, page, pkg, row, shell, shot, tap, tapSystem, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const tile = (name) => tap(page.locator(".tile", { hasText: name }));
const box = (value) => dialog().locator(".amount-box", { hasText: value }).waitFor();
const figure = (title, amount) => page.locator(".figure", { hasText: title }).getByText(amount, { exact: true }).waitFor();
const reportRow = (name, amount) => page.locator(".report-row", { hasText: name }).getByText(amount, { exact: true }).waitFor();
const next = async () => { await wait(800); await tap(button("Nueva venta")); };
const cached = (name) => adb("exec-out", `run-as ${pkg} cat 'cache/tickets/${name}'`);

await check("Android day check", async () => {
  const old = process.env.CRUZVENTA_OLD_APK;
  try { shell("rm -f /sdcard/Download/Ticket*"); } catch { /* there were none */ }
  await install(old ?? apk);
  await open();
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  await tap(button("Productos"));
  await tap(button("Nuevo producto"));
  await field("Nombre").fill("Café");
  await field("Costo (opcional)").fill("80");
  await field("Precio").fill("100");
  await tap(button("Guardar"));
  await row("Café").waitFor();
  await tap(button("Caja"));
  await tap(button("Abrir turno"));
  await field("Dinero inicial en Córdoba").fill("500");
  await tap(inDialog("Abrir turno"));
  await text("Turno n.º 1");
  await tap(button("Vender"));
  await tile("Café");
  await tap(button("Cobrar"));
  await field(/^Recibido/).fill("100");
  await tap(button("Terminar venta"));
  await text("Venta terminada");
  await next();
  if (old) {
    adb("install", "-r", apk);
    await wait(1000);
    await open();
    await button("Inicio").waitFor();
    assert.match(shell(`run-as ${pkg} ls databases`), /cruzventa-before-v\d+-from-v\d+-/);
  }

  // Card for all of it
  await tile("Café");
  await tap(button("Cobrar"));
  await tap(button("Tarjeta"));
  assert.equal(await field(/^Cantidad/).inputValue(), "100.00");
  await field("Referencia (opcional)").fill("4242424242424242");
  await text("No escribas el número de la tarjeta");
  await field("Referencia (opcional)").fill("004512");
  await tap(button("Terminar venta"));
  await text("Venta terminada");

  // The ticket is sent and saved
  await tap(button("Ver ticket"));
  await dialog().locator("img").waitFor();
  await shot("a-ticket");
  await tap(button("Compartir imagen"));
  await wait(2500);
  assert.match(shell("dumpsys activity activities"), /ResumedActivity[^\n]*(ChooserActivity|ResolverActivity|intentresolver)/);
  await shot("a-ticket-share");
  await back();
  await wait(800);
  const image = cached("Ticket 2 Pulpería La Esquina.png");
  assert.equal(image.subarray(1, 4).toString(), "PNG");
  writeFileSync(join(process.argv[2] ?? folder, "android-ticket.png"), image);
  await tap(button("Compartir PDF"));
  await wait(2000);
  await back();
  await wait(800);
  await tap(button("Guardar PDF"));
  await tapSystem(/text="(SAVE|Save|GUARDAR|Guardar)"/);
  await text("Ticket guardado");
  const saved = adb("exec-out", "cat /sdcard/Download/Ticket*.pdf");
  assert.equal(saved.subarray(0, 8).toString(), "%PDF-1.4");
  assert.deepEqual(saved, cached("Ticket 2 Pulpería La Esquina.pdf"));
  await tap(button("Guardar PDF"));
  await wait(1500);
  await back();
  await back();
  await wait(500);
  assert.ok(await page.locator("dialog").count() > 0);
  if (await page.locator(".ticket-paper").count()) await tap(inDialog("Cerrar"));
  await next();

  // Dollars, transfer and cordobas
  for (let n = 0; n < 3; n++) await tile("Café");
  await tap(button("Cobrar"));
  await tap(button("Dólar").first());
  await field(/^Recibido/).fill("5");
  await tap(button("Agregar otro pago"));
  await text("Queda por pagar: C$ 117.00");
  await tap(button("Transferencia"));
  await field(/^Cantidad/).fill("50");
  await tap(button("Agregar otro pago"));
  await field(/^Recibido/).fill("100");
  await box("C$ 33.00");
  await shot("a-pay-combined");
  await tap(button("Terminar venta"));
  await text("Venta terminada");
  await next();

  // The transfer goes back, and the rest in cash
  await tap(button("Ventas"));
  await tap(page.locator(".sale-row", { hasText: "Venta n.º 3" }));
  await tap(button("Devolver productos"));
  await tap(button("Agregar uno: Café"));
  await box("Devolver por transferencia");
  await box("Entregar al cliente");
  await shot("a-return");
  await tap(inDialog("Terminar devolución"));
  await dialog().getByText("Transferencia: −C$ 50.00").waitFor();
  await tap(inDialog("Cerrar"));

  // 500 + 100 + 100 - 33 - 50 = 617, and 5 dollars
  await tap(button("Caja"));
  await tap(button("Hacer corte"));
  await field("Otras monedas o billetes").first().fill("617");
  await field("US$ 5.00: ¿cuántos hay?").fill("1");
  await tap(button("Terminar corte"));
  await tap(button("Sí, terminar"));
  await text("Corte terminado");
  assert.equal(await dialog().getByText("Cuadra").count(), 2);
  await dialog().locator(".detail-row", { hasText: "Tarjeta (1)" }).getByText("C$ 100.00").waitFor();
  await dialog().getByText("Tarjeta y transferencia").scrollIntoViewIfNeeded();
  await shot("a-cut-others");
  await tap(inDialog("Cerrar"));

  // 5 coffees sold and 1 back
  await tap(button("Inicio"));
  await figure("Ventas de hoy", "C$ 400.00");
  await figure("Ganancia de hoy", "C$ 80.00");
  await shot("a-home");
  await tap(button("Reportes"));
  await figure("Vendido", "C$ 400.00");
  await reportRow("Café", "C$ 400.00");
  await tap(button("Forma de pago"));
  await reportRow("Tarjeta", "C$ 100.00");
  await reportRow("Transferencia", "C$ 0.00");
  await reportRow("Efectivo", "C$ 300.00");
  await shot("a-report");
  await tap(button("Elegir"));
  await field("Desde").waitFor();
  await shot("a-report-dates");
  await back();
  await figure("Ventas de hoy", "C$ 400.00");
  shell("wm size 1080x2400; wm density 420; settings put system user_rotation 0");
  await wait(1500);
  await shot("a-phone-home");
});
