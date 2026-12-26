// Customers, notes on the sale and Excel files in the Android app, with real taps.
// With CRUZVENTA_OLD_APK it starts in the version before and updates it in place.
import assert from "node:assert/strict";
import { readSpreadsheet, writeSpreadsheet } from "../packages/core/src/index.ts";
import { adb, apk, back, button, check, field, install, open, page, pkg, row, shell, shot, tap, tapSystem, wait } from "./android-app.mjs";

const text = (value) => page.getByText(value).first().waitFor();
const dialog = () => page.locator("dialog").last();
const inDialog = (name) => dialog().getByRole("button", { name, exact: true });
const closed = () => page.locator("dialog").waitFor({ state: "detached" });
const one = (name) => page.locator(".sale-row", { hasText: name }).first();
const xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Every sheet of a file saved in Downloads, as rows of plain texts. */
async function saved(name) {
  await tapSystem(/text="(SAVE|Save|GUARDAR|Guardar)"/);
  await text("Archivo guardado");
  const all = [];
  await readSpreadsheet(new Uint8Array(adb("exec-out", `cat /sdcard/Download/${name}*.xlsx`)), (rows) => { all.push(rows.map((line) => line.cells.map((cell) => cell?.text ?? null))); return null; });
  return all;
}
const choose = async (titles, rows) => page.locator('input[type="file"]').setInputFiles({
  name: "lista.xlsx", mimeType: xlsx, buffer: Buffer.from(await writeSpreadsheet([{ name: "Hoja1", columns: titles.map((title) => ({ title, width: 12 })), rows }])),
});

await check("Android customers check", async () => {
  const old = process.env.CRUZVENTA_OLD_APK;
  shell("rm -f /sdcard/Download/Plantilla* /sdcard/Download/Ventas* /sdcard/Download/Productos*");
  await install(old ?? apk);
  await open();
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await tap(button("Empezar"));
  await button("Productos").waitFor();
  if (old) {
    // A sale half done in the version before is still there after the update
    await tap(button("Productos"));
    await tap(button("Nuevo producto"));
    await field("Nombre").fill("Cola");
    await field("Precio").fill("15");
    await tap(button("Guardar"));
    await row("Cola").waitFor();
    await tap(button("Vender"));
    await tap(page.locator(".tile", { hasText: "Cola" }));
    await wait(500);
    adb("install", "-r", apk);
    await wait(1000);
    await open();
    await tap(button("Vender"));
    await page.locator(".line", { hasText: "Cola" }).or(page.locator(".ticket", { hasText: "Cola" })).first().waitFor();
    assert.match(shell(`run-as ${pkg} ls databases`), /cruzventa-before-v\d+-from-v\d+-/);
  }

  await tap(button("Inicio"));
  await tap(button("Excel"));
  await tap(button("Guardar plantilla"));
  const titles = (await saved("Plantilla"))[0][0];
  assert.equal(titles.length, 9);
  // Android opens its own window to choose a file
  await tap(button("Elegir archivo"));
  await wait(2000);
  assert.match(shell("dumpsys activity activities"), /ResumedActivity[^\n]*documentsui/i);
  await back();
  await wait(800);
  await choose(["Fecha"], [["x"]]);
  await text("No encontré los títulos");
  await choose(titles, [["Cola", "750", "Bebidas", { value: 1800, decimals: 2 }, null, null, null, { value: 24, decimals: 0 }], ["Queso", null, "Lácteos", "90", null, null, "Libra"], ["Pan", null, null, "nada"]]);
  await text("El precio no está claro: nada");
  if (old) await text("C$ 15.00 → C$ 18.00");
  await shot("c-preview");
  await tap(inDialog("Guardar 2 productos"));
  await row("Queso").waitFor();
  await row("C$ 18.00").waitFor();
  assert.equal(await page.locator(".product-row").count(), 2);

  // A long list, in one go
  await tap(button("Inicio"));
  await tap(button("Excel"));
  await choose(titles, Array.from({ length: 3000 }, (_, n) => [`Artículo ${n + 1}`, `9${String(n).padStart(6, "0")}`, `Grupo ${n % 20}`, { value: 100 + n, decimals: 2 }, { value: 50, decimals: 2 }, null, null, { value: n % 7, decimals: 0 }]));
  await inDialog("Guardar 3000 productos").waitFor({ timeout: 30000 });
  const start = Date.now();
  await tap(inDialog("Guardar 3000 productos"));
  await text("Productos importados").catch(() => page.locator(".product-row").first().waitFor({ timeout: 30000 }));
  console.log(`3000 products saved in ${Date.now() - start} ms`);
  await text(/3[.,]?002/);

  // A customer and a note while selling, kept if the app is closed
  await tap(button("Vender"));
  await tap(page.locator(".sale-info"));
  // The keyboard moves the window while it opens
  await wait(1200);
  await shot("c-info-empty");
  await tap(inDialog("Nuevo cliente"));
  await dialog().getByLabel("Nombre", { exact: true }).fill("María Núñez");
  await dialog().getByLabel(/^Teléfono/).fill("8888-1234");
  await tap(inDialog("Guardar"));
  await dialog().locator(".list-row", { hasText: "María Núñez" }).waitFor();
  await dialog().getByLabel(/^Nota/).fill("Recoge su hijo a las 5");
  await shot("c-info");
  await tap(inDialog("Guardar"));
  await closed();
  if (!old) {
    await page.getByPlaceholder("Buscar por nombre o código").fill("Cola");
    await tap(page.locator(".tile", { hasText: "Cola" }));
  }
  await wait(500);
  shell(`am force-stop ${pkg}`);
  await wait(800);
  await open();
  await tap(button("Vender"));
  await page.locator(".sale-info", { hasText: "Recoge su hijo a las 5" }).waitFor();
  await shot("c-sell");
  await tap(button("Cobrar"));
  await field("Dinero inicial en Córdoba").fill("100");
  await tap(inDialog("Abrir turno"));
  await tap(button("Exacto"));
  await tap(button("Terminar venta"));
  await text("Venta terminada");
  await tap(button("Ver ticket"));
  assert.match(await page.locator(".ticket-paper img").getAttribute("alt"), /Cliente: María Núñez/);
  await back();
  await wait(800);
  await tap(button("Nueva venta"));
  await closed();

  await tap(button("Inicio"));
  await tap(button("Clientes"));
  await tap(one("María Núñez"));
  await text("1 compra");
  await shot("c-customer");
  await tap(dialog().locator(".sale-row"));
  await text("Nota: Recoge su hijo a las 5");
  await back();
  await text("1 compra");
  await back();
  await closed();
  await back();
  await tap(button("Reportes"));
  await tap(button("Cliente"));
  await page.locator(".report-row", { hasText: "María Núñez" }).waitFor();
  await tap(button("Volver"));

  await tap(button("Excel"));
  await tap(button("Compartir").first());
  await wait(2500);
  assert.match(shell("dumpsys activity activities"), /ResumedActivity[^\n]*(ChooserActivity|ResolverActivity|intentresolver)/);
  await shot("c-share");
  await back();
  await wait(800);
  await tap(button("Guardar archivo"));
  const sales = await saved("Ventas");
  assert.equal(sales.length, 4);
  // An open sale takes the new price, like when it is changed by hand
  assert.equal(sales[0][1][2], "18.00");
  assert.equal(sales[0][1][15], "María Núñez");
  await tap(page.locator(".segments").getByRole("button", { name: "Productos", exact: true }));
  await page.locator(".toast").waitFor({ state: "detached" });
  await tap(button("Guardar archivo"));
  assert.equal((await saved("Productos"))[0].length, 3003);
});
shell("rm -f /sdcard/Download/Plantilla* /sdcard/Download/Ventas* /sdcard/Download/Productos*");
