import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inCash } from "@cruzventa/core";
import type { PresentationInput, Product, ProductInput } from "@cruzventa/core";
import { migrate, MIGRATIONS, Store, type SqlDriver } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business, checkDrawer } from "./helpers.ts";

const uuid = () => crypto.randomUUID();
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;

const input = (extra: Partial<ProductInput> = {}): ProductInput => ({ name: "Frijol", code: null, categoryId: null, taxId: null, cost: 1000, price: 2000, ...extra });
const box = (extra: Partial<PresentationInput> = {}): PresentationInput => ({ id: uuid(), name: "Caja", units: 24_000, price: 40_000, code: null, ...extra });
const stockOf = async (product: Product) => (await store.getProduct(product.id))!.stock;
async function sell(lines: Array<{ product: Product; quantity: number; presentationId?: string }>, total: number) {
  const id = uuid();
  await store.sales.saveOpen({ id, slot: 1, lines: lines.map(({ product, ...line }) => ({ id: uuid(), productId: product.id, name: "", price: 0, taxId: null, ...line })) });
  return store.sales.complete(id, inCash({ currency: "NIO", received: total, changeCurrency: "NIO" }), total);
}
/** Everything that must be true of the stock, at any moment. */
async function checkStock(db: SqlDriver) {
  expect(await db.all(`PRAGMA integrity_check`)).toEqual([{ integrity_check: "ok" }]);
  expect(await db.all(`PRAGMA foreign_key_check`)).toEqual([]);
  // Each sale took out exactly what it sold, once.
  expect(await db.all(`SELECT m.id FROM stock_movements m JOIN sale_lines l ON l.id = m.sale_line_id WHERE m.quantity <> -l.stock_quantity OR m.product_id <> l.product_id`)).toEqual([]);
  expect(await db.all(`SELECT l.id FROM sale_lines l WHERE l.product_id IS NOT NULL AND l.stock_quantity * 1000 <>
    l.quantity * COALESCE((SELECT units FROM product_presentations v WHERE v.id = l.presentation_id), 1000)`)).toEqual([]);
  // A finished count wrote every difference, and an unfinished one wrote nothing.
  expect(await db.all(`SELECT c.id FROM stock_counts c JOIN stock_count_items i ON i.count_id = c.id LEFT JOIN stock_movements m ON m.count_id = c.id AND m.product_id = i.product_id
    WHERE COALESCE(m.quantity, 0) <> CASE WHEN c.finished_at IS NULL THEN 0 ELSE i.counted - i.expected END`)).toEqual([]);
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  path = join(folder, "test.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  await store.saveBusiness(business);
  await store.cash.open(uuid(), [{ currency: "NIO", amount: 0 }]);
});
afterEach(() => {
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

describe("tracking", () => {
  it("is off until someone writes how many there are, and older sales do not count", async () => {
    const beans = await store.saveProduct(input());
    expect(beans.stock).toBeNull();
    await sell([{ product: beans, quantity: 2000 }], 4000);
    expect(await stockOf(beans)).toBeNull();
    await store.stock.set(uuid(), beans.id, 10_000);
    expect(await stockOf(beans)).toBe(10_000);
    await sell([{ product: beans, quantity: 3000 }], 6000);
    expect(await stockOf(beans)).toBe(7000);
    await checkStock(driver);
  });

  it("starts from the form, and saving the product again changes nothing", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 5000, minStock: 2000, unit: "lb" }));
    expect(beans).toMatchObject({ stock: 5000, minStock: 2000, unit: "lb" });
    const again = await store.saveProduct({ ...input({ price: 2100 }), tracked: true, startStock: 9000 }, beans.id);
    expect(again).toMatchObject({ stock: 5000, minStock: 2000, unit: "lb", price: 2100 });
  });

  it("can be turned off and on again, starting from what is written then", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 5000 }));
    await store.saveProduct(input({ tracked: false }), beans.id);
    await sell([{ product: beans, quantity: 1000 }], 2000);
    expect(await stockOf(beans)).toBeNull();
    await store.saveProduct(input({ tracked: true, startStock: 3000 }), beans.id);
    expect(await stockOf(beans)).toBe(3000);
    expect((await store.stock.history(beans.id, 10)).map((m) => m.quantity)).toEqual([-2000, 5000]);
  });

  it("lets a product be sold with nothing left", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 1000 }));
    await sell([{ product: beans, quantity: 3000 }], 6000);
    expect(await stockOf(beans)).toBe(-2000);
    await store.stock.set(uuid(), beans.id, 4000, "conté");
    expect(await stockOf(beans)).toBe(4000);
  });
});

describe("movements", () => {
  it("add and take out, once each, and cannot be changed", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 10_000 }));
    const base = { productId: beans.id, reason: null, note: "" };
    const id = uuid();
    await store.stock.move(id, { ...base, kind: "received", quantity: 24_000 });
    await store.stock.move(id, { ...base, kind: "received", quantity: 24_000 });
    await store.stock.move(uuid(), { ...base, kind: "house", quantity: 1500 });
    await store.stock.move(uuid(), { ...base, kind: "waste", reason: "expired", quantity: 500 });
    expect(await stockOf(beans)).toBe(32_000);
    expect(await store.stock.recent(10)).toMatchObject([{ kind: "waste", reason: "expired" }, { kind: "house", quantity: -1500 }, { kind: "received" }, { kind: "initial" }]);
    expect(await driver.all(`SELECT DISTINCT cost, currency FROM stock_movements`)).toEqual([{ cost: 1000, currency: "NIO" }]);
    await expect(driver.batch([{ sql: `UPDATE stock_movements SET quantity = 1` }])).rejects.toThrow();
    await expect(driver.batch([{ sql: `DELETE FROM stock_movements` }])).rejects.toThrow();
  });

  it("refuse what makes no sense", async () => {
    const beans = await store.saveProduct(input());
    const base = { productId: beans.id, kind: "received" as const, reason: null, note: "" };
    await expect(store.stock.move(uuid(), { ...base, quantity: 1000 })).rejects.toThrow("not_found");
    await expect(store.stock.move(uuid(), { ...base, quantity: 0 })).rejects.toThrow("invalid");
    await expect(store.stock.set(uuid(), beans.id, -1)).rejects.toThrow("invalid");
  });

  it("list what is running out", async () => {
    const save = (name: string, startStock: number, minStock: number | null) => store.saveProduct(input({ name, tracked: true, startStock, minStock }));
    await save("a", 5000, 5000);
    await save("b", 6000, 5000);
    await save("c", 0, null);
    await save("d", 1000, null);
    await store.saveProduct(input({ name: "e" }));
    expect((await store.listProducts({ low: true, limit: 10 })).map((p) => p.name)).toEqual(["a", "c"]);
    expect(await store.countProducts({ low: true })).toBe(2);
  });
});

describe("presentations", () => {
  it("share one stock and take out exactly what they hold", async () => {
    const half = box({ name: "Media libra", units: 500, price: 1100 });
    const sack = box({ name: "Saco", units: 100_000, price: 180_000 });
    const beans = await store.saveProduct(input({ unit: "lb", tracked: true, startStock: 250_000, presentations: [sack, half] }));
    expect(beans.presentationCount).toBe(2);
    const sale = await sell([
      { product: beans, quantity: 1000, presentationId: sack.id }, { product: beans, quantity: 3000, presentationId: half.id }, { product: beans, quantity: 1250 },
    ], 180_000 + 3300 + 2500);
    expect(await stockOf(beans)).toBe(250_000 - 100_000 - 1500 - 1250);
    expect(sale.lines.map((l) => l.presentationName)).toEqual(["Saco", "Media libra", null]);
    expect(await driver.all(`SELECT cost FROM sale_lines ORDER BY position`)).toEqual([{ cost: 100_000 }, { cost: 500 }, { cost: 1000 }]);
    await checkStock(driver);
  });

  it("are found by their own code, which nothing else can have", async () => {
    const pack = box({ code: "012345678905" });
    const beans = await store.saveProduct(input({ code: "111", presentations: [pack] }));
    expect(await store.findByCode("0012345678905")).toMatchObject({ product: { id: beans.id }, presentation: { id: pack.id } });
    expect(await store.findToSell("111")).toMatchObject({ product: { id: beans.id }, presentation: null });
    expect(await store.findByCode("999")).toBeNull();
    expect((await store.listProducts({ text: "01234", limit: 5 })).length).toBe(1);
    await expect(store.saveProduct(input({ code: "0012345678905" }))).rejects.toMatchObject({ reason: "code_taken", detail: "0012345678905" });
    await expect(store.saveProduct(input({ presentations: [box({ code: "111" })] }))).rejects.toThrow("code_taken");
    await expect(store.saveProduct(input({ code: "5", presentations: [box({ code: "5" })] }))).rejects.toThrow("code_taken");
    await store.saveProduct(input({ code: "111" }), beans.id);
    await expect(store.saveProduct(input({ code: "012345678905" }), beans.id)).rejects.toThrow("code_taken");
    await store.deleteProduct(beans.id);
    await store.saveProduct(input({ code: "012345678905" }));
  });

  it("can swap codes, change and be removed without touching past or open sales", async () => {
    const [one, two] = [box({ name: "A", code: "1" }), box({ name: "B", code: "2" })];
    const beans = await store.saveProduct(input({ tracked: true, startStock: 100_000, presentations: [one, two] }));
    const done = await sell([{ product: beans, quantity: 1000, presentationId: one.id }], 40_000);
    await store.saveProduct(input({ presentations: [{ ...one, code: "2" }, { ...two, code: "1" }] }), beans.id);
    expect((await store.findByCode("2"))!.presentation!.name).toBe("A");
    const open = uuid();
    await store.sales.saveOpen({ id: open, slot: 1, lines: [{ id: uuid(), productId: beans.id, name: "", price: 0, taxId: null, quantity: 1000, presentationId: one.id }] });
    await store.saveProduct(input({ presentations: [] }), beans.id);
    expect(await store.presentations(beans.id)).toEqual([]);
    expect((await store.sales.listOpen())[0]!.lines[0]).toMatchObject({ presentationName: "A", units: 24_000, price: 40_000 });
    await store.sales.complete(open, inCash({ currency: "NIO", received: 40_000, changeCurrency: "NIO" }), 40_000);
    expect((await store.sales.get(done.id))!.lines[0]!.presentationName).toBe("A");
    expect(await stockOf(beans)).toBe(52_000);
  });

  it("follow a change of main currency", async () => {
    const beans = await store.saveProduct(input({ presentations: [box()] }));
    await store.saveBusiness({ ...business, baseCurrency: "CRC", secondCurrency: null, exchangeRate: null }, { keepPriceNumbers: true });
    const factor = (await store.getProduct(beans.id))!.price / 2000;
    expect((await store.presentations(beans.id))[0]!.price).toBe(40_000 * factor);
  });
});

describe("counting", () => {
  it("applies only the differences, and only at the end", async () => {
    const [a, b, c] = await Promise.all(["a", "b", "c"].map((name) => store.saveProduct(input({ name, tracked: true, startStock: 10_000 })))) as [Product, Product, Product];
    const count = await store.stock.startCount(uuid(), null, false);
    expect(count).toMatchObject({ total: 3, counted: 0 });
    await store.stock.countItem(count.id, a.id, 8000);
    await store.stock.countItem(count.id, b.id, 10_000);
    expect(await stockOf(a)).toBe(10_000);
    expect(await store.stock.differences(count.id)).toMatchObject([{ name: "a", counted: 8000, expected: 10_000 }]);
    expect((await store.stock.countItems(count.id, { pending: true, limit: 10 })).map((i) => i.name)).toEqual(["c"]);
    await store.stock.finishCount(count.id);
    await store.stock.finishCount(count.id);
    expect([await stockOf(a), await stockOf(b), await stockOf(c)]).toEqual([8000, 10_000, 10_000]);
    await expect(store.stock.countItem(count.id, c.id, 1)).rejects.toThrow();
    expect(await store.stock.currentCount()).toBeNull();
    await checkStock(driver);
  });

  it("can be paused while the shop keeps selling", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 10_000 }));
    const count = await store.stock.startCount(uuid(), null, false);
    await store.stock.countItem(count.id, beans.id, 9000);
    await sell([{ product: beans, quantity: 2000 }], 4000);
    driver.close();
    driver = new NodeSqliteDriver(path);
    store = await Store.open(driver);
    expect(await store.stock.currentCount()).toMatchObject({ id: count.id, counted: 1 });
    await store.stock.finishCount(count.id);
    // 9 on the shelf when it was counted, minus the 2 sold later.
    expect(await stockOf(beans)).toBe(7000);
  });

  it("starts the stock of new products, and only one can be open", async () => {
    const category = await store.saveCategory({ name: "Granos", color: "clay" });
    const beans = await store.saveProduct(input({ categoryId: category }));
    await store.saveProduct(input({ name: "Otro" }));
    const count = await store.stock.startCount(uuid(), category, true);
    expect(count).toMatchObject({ total: 1, categoryName: "Granos" });
    await expect(store.stock.startCount(uuid(), null, false)).rejects.toThrow("count_open");
    await store.stock.countItem(count.id, beans.id, 6000);
    await sell([{ product: beans, quantity: 1000 }], 2000);
    // Moving it to another category does not lose what was counted.
    await store.saveProduct(input(), beans.id);
    await store.stock.countItem(count.id, beans.id, 4000);
    await store.stock.finishCount(count.id);
    expect(await stockOf(beans)).toBe(4000);
    await checkStock(driver);
  });

  it("asks to count again what was corrected by hand", async () => {
    const [beans, rice] = await Promise.all(["Frijol", "Arroz"].map((name) => store.saveProduct(input({ name, tracked: true, startStock: 10_000 })))) as [Product, Product];
    const count = await store.stock.startCount(uuid(), null, false);
    await store.stock.countItem(count.id, beans.id, 7000);
    await store.stock.countItem(count.id, rice.id, 8000);
    await store.stock.set(uuid(), beans.id, 7000);
    // Stopping and starting again also writes a new number.
    await store.saveProduct(input({ name: "Arroz", tracked: false }), rice.id);
    await store.saveProduct(input({ name: "Arroz", tracked: true, startStock: 8000 }), rice.id);
    expect(await store.stock.currentCount()).toMatchObject({ total: 2, counted: 0 });
    await store.stock.countItem(count.id, rice.id, 6000);
    // Saving the product without touching its stock keeps what was counted.
    await store.saveProduct(input({ name: "Arroz", tracked: true }), rice.id);
    await store.stock.finishCount(count.id);
    expect([await stockOf(beans), await stockOf(rice)]).toEqual([7000, 6000]);
    await checkStock(driver);
  });

  it("can be forgotten without changing the stock", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 10_000 }));
    const count = await store.stock.startCount(uuid(), null, false);
    await store.stock.countItem(count.id, beans.id, 1000);
    await store.stock.discardCount(count.id);
    expect(await stockOf(beans)).toBe(10_000);
    expect(await store.stock.currentCount()).toBeNull();
  });
});

it("keeps everything from the version before", async () => {
  const old = new NodeSqliteDriver(join(folder, "old.db"));
  await migrate(old, MIGRATIONS.slice(0, 3));
  const now = "2026-12-23T10:00:00.000Z";
  await old.batch([
    { sql: `INSERT INTO products (id, name, name_search, cost, price, created_at, updated_at, device_id) VALUES ('p', 'Arroz', 'arroz', 100, 200, ?, ?, 'd')`, params: [now, now] },
    { sql: `INSERT INTO shifts VALUES ('t', 1, ?, ?, 'd')`, params: [now, now] },
    { sql: `INSERT INTO sales (id, number, base_currency, prices_include_tax, total, tax, rounding, shift_id, created_at, updated_at, device_id) VALUES ('s', 1, 'NIO', 1, 200, 0, 0, 't', ?, ?, 'd')`, params: [now, now] },
    { sql: `INSERT INTO sale_lines (id, sale_id, position, product_id, name, price, quantity, tax_rate, tax, total, created_at, updated_at, device_id) VALUES ('l', 's', 0, 'p', 'Arroz', 200, 1000, 0, 0, 200, ?, ?, 'd')`, params: [now, now] },
  ]);
  const upgraded = await Store.open(old);
  expect(await upgraded.getProduct("p")).toMatchObject({ name: "Arroz", stock: null, unit: "unit", presentationCount: 0 });
  expect((await upgraded.sales.get("s"))!.lines).toMatchObject([{ name: "Arroz", presentationName: null, total: 200 }]);
  old.close();
});

it("stays whole when the program is killed again and again", async () => {
  const beans = await store.saveProduct(input({ tracked: true, startStock: 50_000, presentations: [box()] }));
  driver.close();
  const said: string[] = [];
  for (let round = 0; round < 6; round++) {
    await new Promise<void>((done, fail) => {
      const child = spawn(process.execPath, [fileURLToPath(new URL("stock-writer.ts", import.meta.url)), path], { stdio: ["ignore", "pipe", "pipe"] });
      let errors = "";
      child.stderr.on("data", (text) => { errors += text; });
      child.stdout.on("data", (text) => {
        said.push(...String(text).split("\n").filter((id) => id.length === 36));
      });
      child.stdout.once("data", () => setTimeout(() => child.kill("SIGKILL"), 40 + round * 37));
      child.on("exit", (code) => (code ? fail(new Error(errors)) : done()));
    });
    driver = new NodeSqliteDriver(path);
    store = await Store.open(driver);
    await checkStock(driver);
    await checkDrawer(driver);
    // Every sale of a tracked product moved its stock.
    expect(await driver.all(`SELECT l.id FROM sale_lines l WHERE NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.sale_line_id = l.id)`)).toEqual([]);
    const saved = await driver.all<{ id: string }>(`SELECT id FROM sales UNION ALL SELECT id FROM stock_movements`);
    const ids = new Set(saved.map((row) => row.id));
    expect(said.filter((id) => !ids.has(id))).toEqual([]);
    driver.close();
  }
  expect(said.length).toBeGreaterThan(12);
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  const [sum] = await driver.all<{ total: number }>(`SELECT SUM(quantity) AS total FROM stock_movements`);
  expect(await stockOf(beans)).toBe(sum!.total);
}, 30_000);
