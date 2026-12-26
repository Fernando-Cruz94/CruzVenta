// Logo, color, language, templates and hidden parts of the program in the Android app, with real taps.
// With CRUZVENTA_OLD_APK it starts in the version before and updates it in place.
import assert from "node:assert/strict";
import { adb, apk, back, button, check, field, install, open, page, pkg, problems, row, shell, shot, tap, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const none = async (locator, why) => assert.equal(await locator.count(), 0, why);
const option = (name) => page.locator("label.check", { hasText: new RegExp(`^${name}`) });
const saved = async (work) => { await work(); await page.locator(".toast", { hasText: "Guardado" }).waitFor(); await page.locator(".toast").waitFor({ state: "detached" }); };
const primary = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--primary").trim());
const drawing = async () => Buffer.from((await page.evaluate(() => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 900, height: 400 });
  const context = canvas.getContext("2d");
  context.fillStyle = "#96410c";
  context.beginPath(); context.arc(200, 200, 160, 0, 7); context.fill();
  context.font = "bold 170px sans-serif"; context.fillText("Sol", 420, 260);
  return canvas.toDataURL("image/png");
})).split(",")[1], "base64");
async function pin(digits) {
  await page.locator(".pin").last().waitFor();
  for (const digit of digits) await tap(page.locator(".pin").last().getByRole("button", { name: digit, exact: true }));
  await tap(page.locator(".pin button.primary").last());
}
const restart = async () => { await wait(300); shell(`am force-stop ${pkg}`); await wait(800); await open(); await page.locator(".nav, .lock").first().waitFor(); };

await check("Android look check", async () => {
  const old = process.env.CRUZVENTA_OLD_APK;
  await install(old ?? apk);
  await open();
  if (old) {
    await field("Nombre del negocio").fill("Pulpería El Sol");
    await field("Moneda principal").selectOption("NIO");
    await tap(button("Empezar"));
    await button("Productos").waitFor();
    adb("install", "-r", apk);
    await wait(1000);
    await open();
    // Everything as it was: all the parts on, in navy
    await button("Inventario").waitFor();
    assert.equal(await primary(), "#1a2f5f");
    assert.match(shell(`run-as ${pkg} ls databases`), /cruzventa-before-v\d+-from-v\d+-/);
    await tap(button("Inicio"));
    for (const name of ["Compras y gastos", "Clientes", "Excel"]) await button(name).waitFor();
  } else {
    await tap(button("English"));
    await page.getByLabel(/^Country/).waitFor();
    await tap(button("Español"));
    await page.getByLabel(/^País/).selectOption({ label: "Nicaragua" });
    await page.getByLabel(/^Tipo de negocio/).selectOption({ label: "Pulpería o abarrotes" });
    await text("Impuesto IVA de 15%");
    await shot("l-setup");
    await field("Nombre del negocio").fill("Pulpería El Sol");
    await field("Tipo de cambio").fill("36.60");
    await tap(button("Empezar"));
    await button("Productos").waitFor();
  }
  await tap(button("Productos"));
  await tap(button("Nuevo producto"));
  await field("Nombre").fill("Cola");
  await field("Precio").fill("15");
  if (!old) await field("Categoría").selectOption({ label: "Bebidas" });
  await page.getByLabel(/^Llevar existencias/).check();
  await field("¿Cuántas hay ahora?").fill("5");
  await tap(button("Guardar"));
  await row("Hay 5").waitFor();

  // Android opens its own window to choose the logo
  await tap(button("Ajustes"));
  await tap(button("Elegir logo"));
  await wait(2000);
  assert.doesNotMatch(shell("dumpsys activity activities"), new RegExp(`ResumedActivity[^\\n]*${pkg}`));
  await back();
  await wait(800);
  await saved(async () => page.locator('input[type="file"]').first().setInputFiles({ name: "sol.png", mimeType: "image/png", buffer: await drawing() }));
  await saved(() => tap(page.locator(".segments").getByRole("button", { name: "Naranja", exact: true })));
  assert.equal(await primary(), "#96410c");
  await shot("l-look");
  for (const name of ["Inventario", "Compras y gastos", "Tarjeta y transferencia", "Excel"]) await saved(() => tap(option(name)));
  await shot("l-modules");
  await restart();
  assert.equal(await primary(), "#96410c");
  await none(button("Inventario"), "Stock is off");
  await tap(button("Inicio"));
  await button("Reportes").waitFor();
  for (const name of ["Compras y gastos", "Excel"]) await none(button(name), name);
  await shot("l-home");

  // A sale without the hidden parts, and its ticket with the logo
  await tap(page.locator(".nav").getByRole("button", { name: "Vender", exact: true }));
  await tap(page.locator(".tile", { hasText: "Cola" }));
  await shot("l-sell");
  await tap(button("Cobrar"));
  await dialog().waitFor();
  for (const input of await dialog().getByLabel(/^Dinero inicial/).all()) await input.fill("100");
  await tap(inDialog("Abrir turno"));
  await button("Exacto").waitFor();
  await none(button("Tarjeta"), "Only cash");
  await tap(button("Exacto"));
  await tap(button("Terminar venta"));
  await tap(button("Ver ticket"));
  await page.locator(".ticket-paper img").waitFor();
  await shot("l-ticket");
  await tap(inDialog("Cerrar"));
  await wait(800);
  await tap(button("Nueva venta"));

  // Taking money out has no expenses to offer
  await tap(button("Caja"));
  await tap(button("Salida"));
  await dialog().waitFor();
  assert.deepEqual(await field("Motivo").locator("option").allTextContents(), ["Pago a proveedor", "Retiro del dueño", "Otro"]);
  await tap(inDialog("Cancelar"));
  await page.locator("dialog").waitFor({ state: "detached" });

  await tap(button("Ajustes"));
  await saved(() => tap(option("Inventario")));
  await tap(button("Productos"));
  await row("Hay 4").waitFor();

  // The PIN screen
  await tap(button("Ajustes"));
  await tap(button("Activar PIN"));
  await dialog().getByLabel("Nombre", { exact: true }).fill("Ana");
  await field("PIN").fill("1111");
  await field("Repite el PIN").fill("1111");
  await tap(button("Activar PIN").last());
  await tap(page.locator("dialog input[type=checkbox]"));
  await tap(inDialog("Listo"));
  await restart();
  await page.locator(".lock img").waitFor();
  await shot("l-lock");
  await pin("1111");
  await page.locator(".lock").waitFor({ state: "detached" });
  assert.deepEqual(problems, []);
});
