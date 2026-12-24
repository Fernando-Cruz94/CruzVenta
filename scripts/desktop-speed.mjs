// Measures the product list with 5,000 made-up products, on a CPU slowed down 4 times.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import electronPath from "electron";
import { _electron } from "playwright-core";

const data = mkdtempSync(join(tmpdir(), "cruzventa-speed-"));
const launch = async () => {
  const app = await _electron.launch({ executablePath: electronPath, args: [resolve("apps/desktop")], env: { ...process.env, CRUZVENTA_DATA_DIR: data } });
  return { app, page: await app.firstWindow() };
};
let app;
let page;
try {
  ({ app, page } = await launch());
  await page.getByText("Prepara tu negocio").waitFor();
  await app.close();
  const db = new DatabaseSync(join(data, "data", "cruzventa.db"));
  const now = new Date().toISOString();
  const photo = `data:image/jpeg;base64,${"A".repeat(20_000)}`;
  db.exec("BEGIN");
  db.prepare(`INSERT INTO business (id, name, phone, address, base_currency, number_format, prices_include_tax, created_at, updated_at, device_id) VALUES ('b', 'Prueba', '', '', 'NIO', 'comma-dot', 1, ?, ?, 'd')`).run(now, now);
  const product = db.prepare(`INSERT INTO products (id, name, name_search, cost, price, created_at, updated_at, device_id) VALUES (?, ?, ?, 100, 200, ?, ?, 'd')`);
  const picture = db.prepare(`INSERT INTO product_photos VALUES (?, ?, ?, ?, ?, 'd')`);
  for (let n = 0; n < 5000; n++) {
    const name = `Producto ${String(n).padStart(4, "0")}`;
    product.run(`p${n}`, name, name.toLowerCase(), now, now);
    picture.run(`p${n}`, photo, `v${n}`, now, now);
  }
  db.exec("COMMIT");
  db.close();

  const start = performance.now();
  ({ app, page } = await launch());
  await page.locator(".tile").first().waitFor();
  console.log(`Open the program: ${Math.round(performance.now() - start)} ms`);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const timed = async (label, limit, action) => {
    const from = performance.now();
    await action();
    const ms = Math.round(performance.now() - from);
    console.log(`${label}: ${ms} ms`);
    assert.ok(ms < limit, `${label} is too slow`);
  };
  // Thirty different products as fast as the page allows, after scrolling through many.
  const selling = await page.evaluate(async () => {
    const box = document.querySelector(".tiles-box");
    while (document.querySelectorAll(".tile").length < 600) { box.scrollTop = box.scrollHeight; await new Promise(requestAnimationFrame); }
    const times = [];
    for (const tile of [...document.querySelectorAll(".tile")].slice(0, 30)) {
      const from = performance.now();
      tile.click();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      times.push(performance.now() - from);
    }
    return { worst: Math.round(Math.max(...times)), usual: Math.round(times.sort((a, b) => a - b)[15]), lines: document.querySelectorAll(".ticket-line").length };
  });
  console.log(`Add a product to a sale, slowest of 30: ${selling.worst} ms, usual: ${selling.usual} ms`);
  assert.equal(selling.lines, 30);
  assert.ok(selling.worst < 250, "Selling is too slow");
  await page.getByRole("button", { name: "Productos", exact: true }).click();
  const search = page.getByLabel("Buscar por nombre o código");
  await timed("Search", 800, async () => { await search.fill("4999"); await page.getByText("1 producto", { exact: true }).waitFor(); });
  await search.fill("");
  await page.getByText("5000 productos").waitFor();
  await timed("Scroll through 1,200 products", 15000, () => page.evaluate(async () => {
    const box = document.querySelector(".scroller");
    while (document.querySelectorAll(".product-row").length < 1200) { box.scrollTop = box.scrollHeight; await new Promise(requestAnimationFrame); }
  }));
  // Measured inside the page, so the test tool's own waiting does not count.
  const opening = Math.round(await page.evaluate(async () => {
    const from = performance.now();
    [...document.querySelectorAll(".product-row")].at(-1).click();
    while (!document.querySelector(".editor form")) await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return performance.now() - from;
  }));
  console.log(`Open a product after scrolling: ${opening} ms`);
  assert.ok(opening < 400, "Opening a product is too slow");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  rmSync(data, { recursive: true, force: true, maxRetries: 5 });
}
