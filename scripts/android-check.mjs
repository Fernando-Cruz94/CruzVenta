// Walks through the Android app on a running emulator, sized as a tablet, with made-up data.
// It erases the app's data first, so it refuses to run on a real device.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _android } from "playwright-core";

const adbPath = join(process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA, "Android", "Sdk"), "platform-tools", "adb.exe");
const pkg = "com.cruzventa.app";
const shots = resolve(process.argv[2] ?? join(tmpdir(), "cruzventa-shots"));
mkdirSync(shots, { recursive: true });
const [device] = (await _android.devices()).filter((d) => d.serial().startsWith("emulator-"));
assert.ok(device, "Start the emulator first");
const adb = (...args) => execFileSync(adbPath, ["-s", device.serial(), ...args], { maxBuffer: 1 << 27 });
const shell = (command) => adb("shell", command).toString();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const shot = async (name) => { await wait(500); writeFileSync(join(shots, `${name}.png`), adb("exec-out", "screencap", "-p")); };

let page;
const problems = [];
async function open() {
  shell(`am start -W -n ${pkg}/.MainActivity`);
  page = await (await device.webView({ pkg })).page();
  page.setDefaultTimeout(8000);
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${m.text()} ${m.location().url}`); });
  page.on("pageerror", (e) => problems.push(String(e)));
}
const button = (name) => page.getByRole("button", { name, exact: true });
const field = (name) => page.getByLabel(name, { exact: true });
const row = (name) => page.locator(".product-row", { hasText: name });
const back = async () => { shell("input keyevent 4"); await wait(400); };

const folder = mkdtempSync(join(tmpdir(), "cruzventa-android-"));
try {
  shell("wm size 1600x2560; wm density 320; settings put system accelerometer_rotation 0; settings put system user_rotation 1");
  shell(`pm clear ${pkg}`);
  await wait(1500);
  await open();
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await field("Segunda moneda").selectOption("USD");
  await field("Tipo de cambio").fill("36.60");
  await button("Empezar").click();
  await page.getByText("Todavía no hay productos").waitFor();

  await button("Ajustes").click();
  await button("Agregar").click();
  await field("Nombre del impuesto").fill("IVA");
  await field("Porcentaje").fill("15");
  await button("Guardar").last().click();
  await page.getByText("IVA, 15%").waitFor();
  await button("Productos").click();
  await button("Organizar").click();
  await button("Nueva categoría").click();
  await field("Nombre de la categoría").fill("Granos");
  await button("Guardar").click();
  await button("Cerrar").click();

  await button("Nuevo producto").click();
  await field("Nombre").fill("Azúcar, 1 lb");
  await field("Costo (opcional)").fill("13.5");
  await field("Precio").fill("17");
  await field("Categoría").selectOption({ label: "Granos" });
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 1600; c.height = 1000;
    const x = c.getContext("2d"); x.fillStyle = "#12659a"; x.fillRect(0, 0, 1600, 1000);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.locator('input[type="file"]').first().setInputFiles({ name: "p.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.locator(".photo.big img").waitFor();
  await button("Guardar").click();
  await row("Azúcar").locator("img").waitFor();
  await row("Azúcar").getByText("Ganas C$ 3.50").waitFor();
  await field("Buscar por nombre o código").fill("azuc");
  await page.getByText("1 producto", { exact: true }).waitFor();

  // Back button: asks before losing changes, then closes the form
  await row("Azúcar").click();
  await field("Precio").fill("18");
  await shot("a2-tablet");
  await back();
  if (!(await button("Seguir editando").isVisible())) await back(); // The first press may only hide the keyboard.
  await button("Seguir editando").waitFor();
  await back();
  assert.equal(Number(await field("Precio").inputValue()), 18);
  await button("Guardar").click();
  await row("Azúcar").getByText("C$ 18.00").waitFor();

  // The database: a failed save leaves nothing behind
  const db = (method, options) => page.evaluate(
    ([m, o]) => window.Capacitor.Plugins.CapacitorSQLite[m]({ database: "cruzventa", readonly: false, ...o }).then((r) => r ?? {}, (e) => ({ error: String(e) })), [method, options]);
  const failed = await db("executeSet", { transaction: true, set: [
    { statement: "INSERT INTO local_meta (key, value) VALUES (?, ?)", values: ["half", "x"] },
    { statement: "INSERT INTO products (id) VALUES (?)", values: ["broken"] },
  ] });
  assert.ok(failed.error, "A broken save must fail");
  const query = async (statement) => (await db("query", { statement, values: [] })).values;
  assert.equal((await query("SELECT COUNT(*) AS n FROM local_meta WHERE key = 'half'"))[0].n, 0);
  assert.deepEqual(await query("PRAGMA foreign_keys"), [{ foreign_keys: 1 }]);
  assert.deepEqual(await query("PRAGMA synchronous"), [{ synchronous: 2 }]);

  await button("Ajustes").click();
  await button("Oscuro").click();
  await shot("a3-tablet-dark");
  await button("Claro").click();

  // Everything survives a sudden stop
  await button("Productos").click();
  await button("Nuevo producto").click();
  await field("Nombre").fill("Pan dulce");
  await field("Precio").fill("12");
  await button("Guardar").click();
  await row("Pan dulce").waitFor();
  shell(`am force-stop ${pkg}`);
  for (const suffix of ["", "-wal", "-journal"]) {
    try { writeFileSync(join(folder, `copy.db${suffix}`), adb("exec-out", "run-as", pkg, "cat", `databases/cruzventaSQLite.db${suffix}`)); } catch { /* not every mode has these files */ }
  }
  const copy = new DatabaseSync(join(folder, "copy.db"));
  assert.equal(copy.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.deepEqual(copy.prepare("SELECT name, price FROM products ORDER BY name").all().map((r) => ({ ...r })),
    [{ name: "Azúcar, 1 lb", price: 1800 }, { name: "Pan dulce", price: 1200 }]);
  copy.close();
  await wait(800);
  await open();
  await page.getByText("2 productos").waitFor();
  await row("Azúcar").locator("img").waitFor();

  // Phone size, with the keyboard open over a low field
  shell("settings put system user_rotation 0; wm size reset; wm density reset");
  await wait(1500);
  await row("Pan dulce").click();
  await field("Código (opcional)").click();
  await wait(1200);
  await shot("a4-phone-keyboard");
  await back();
  await shot("a5-phone");
  assert.deepEqual(problems, []);
  console.log(`Android check passed. Screenshots: ${shots}`);
} catch (error) {
  console.error(error, problems);
  await shot("a-failure");
  process.exitCode = 1;
} finally {
  shell("wm size reset; wm density reset; settings put system user_rotation 0");
  rmSync(folder, { recursive: true, force: true });
  await device.close();
}
