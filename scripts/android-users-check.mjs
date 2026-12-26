// Walks through people, PINs, discounts and returns in the Android app with real taps.
// With CRUZVENTA_OLD_APK it starts in the version before and updates it in place.
import assert from "node:assert/strict";
import { adb, apk, back, button, check, field, install, open, page, pkg, row, shell, shot, tap, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const inDialog = (name) => page.locator("dialog").last().getByRole("button", { name, exact: true });
const locked = () => page.locator(".lock");
async function pin(digits) {
  await page.locator(".pin").last().waitFor();
  for (const digit of digits) await tap(page.locator(".pin").last().getByRole("button", { name: digit, exact: true }));
  await tap(page.locator(".pin button.primary").last());
}
const enter = async (name, digits) => { await tap(button(name)); await pin(digits); await locked().waitFor({ state: "detached" }); };
const tile = (name) => tap(page.locator(".tile", { hasText: name }));
async function charge(received) {
  await tap(button("Cobrar"));
  await field(/^Recibido/).fill(received);
  await tap(button("Terminar venta"));
  await text("Venta terminada");
  await wait(800);
  await tap(button("Nueva venta"));
}
const openSale = async (number) => {
  await tap(button("Ventas"));
  await tap(page.locator(".sale-row", { hasText: `Venta n.º ${number}` }));
};

await check("Android users check", async () => {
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
  await field("Nombre").fill("Queso");
  await field("Precio").fill("50");
  await field("Se vende por").selectOption("lb");
  await page.getByLabel(/^Llevar existencias/).check();
  await field("¿Cuántas hay ahora?").fill("10");
  await tap(button("Guardar"));
  await row("Queso").waitFor();
  await tap(button("Caja"));
  await tap(button("Abrir turno"));
  await field("Dinero inicial en Córdoba").fill("500");
  await tap(inDialog("Abrir turno"));
  await text("Turno n.º 1");
  await tap(button("Vender"));
  await tile("Queso");
  await charge("50");
  await tile("Queso");
  await wait(500);

  if (old) {
    adb("install", "-r", apk);
    await wait(1000);
    await open();
    await page.locator(".ticket-line", { hasText: "Queso" }).waitFor();
    assert.match(shell(`run-as ${pkg} ls databases`), /cruzventa-before-v\d+-from-v\d+-/);
  }
  // A sale of the version before can be cancelled
  await openSale(1);
  await tap(button("Cancelar venta"));
  await tap(inDialog("Cancelar venta"));
  await page.locator("dialog .notice", { hasText: "Cancelada" }).waitFor();
  await tap(inDialog("Cerrar"));
  await tap(button("Productos"));
  await row("Queso").getByText("Hay 10 lb").waitFor();

  await tap(button("Ajustes"));
  await tap(button("Activar PIN"));
  await field("Nombre").fill("Fernanda");
  await field("PIN").fill("1111");
  await field("Repite el PIN").fill("1111");
  await tap(inDialog("Activar PIN"));
  await tap(field("Ya lo anoté"));
  await shot("a-users-code");
  await tap(button("Listo"));
  await tap(button("Nuevo usuario"));
  await field("Nombre").fill("Luis");
  await field("PIN").fill("2222");
  await field("Repite el PIN").fill("2222");
  await tap(inDialog("Guardar"));
  await page.locator(".list-row", { hasText: "Luis" }).waitFor();
  await shot("a-users-list");

  await tap(page.locator(".who:visible"));
  await locked().waitFor();
  await shot("a-users-lock");
  assert.doesNotMatch(shell("dumpsys input_method"), /mInputShown=true/, "The numbers on screen are enough");
  await enter("Luis", "2222");
  await page.locator(".ticket-line", { hasText: "Queso" }).waitFor();
  await tap(button("Descuento"));
  await pin("2222");
  await text("Ese PIN no es correcto.");
  await back();
  await page.locator("dialog").waitFor({ state: "detached" });
  await tap(button("Descuento"));
  await pin("1111");
  await tap(button("10%"));
  await tap(button("Aplicar"));
  await page.locator(".ticket-total", { hasText: "C$ 45.00" }).waitFor();
  await charge("45");

  await openSale(2);
  await tap(button("Devolver productos"));
  await pin("1111");
  await field("Cantidad que devuelve: Queso").fill("0.5");
  await tap(page.locator(".return-line").getByRole("checkbox"));
  await page.locator(".change-box", { hasText: "C$ 22.50" }).waitFor();
  await shot("a-users-return");
  await tap(button("Terminar devolución"));
  await page.locator("dialog", { hasText: "Devuelto: 0.5" }).waitFor();
  await back();

  // Ended by Android, it opens locked and keeps everything
  shell(`am force-stop ${pkg}`);
  await wait(600);
  await open();
  await locked().waitFor();
  await enter("Luis", "2222");
  await tap(button("Caja"));
  await tap(button("Salida"));
  await text("Para sacar dinero de la caja");
  await back();
  await tap(button("Hacer corte"));
  await field("Otras monedas o billetes").first().fill("522.50");
  await tap(button("Terminar corte"));
  await tap(button("Sí, terminar"));
  await text("Hizo el corte Luis");
  await page.locator(".report-difference", { hasText: "Cuadra" }).first().waitFor();
  await shot("a-users-report");
  await back();
  await tap(page.locator(".who:visible"));
  await enter("Fernanda", "1111");
  await tap(button("Ajustes"));
  await tap(button("Registro de actividad"));
  await page.locator(".list-row", { hasText: "Devolución · Venta n.º 2 · C$ 22.50" }).getByText("Luis · Lo permitió Fernanda").waitFor();
  await shot("a-users-activity");
});
