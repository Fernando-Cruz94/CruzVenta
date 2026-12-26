import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inCash } from "@cruzventa/core";
import type { BusinessInput, Product } from "@cruzventa/core";
import { migrate, MIGRATIONS, Store, type OpenLineInput } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

const business: BusinessInput = {
  name: "Pulpería", phone: "", address: "", baseCurrency: "NIO", secondCurrency: "USD",
  exchangeRate: 36_600_000, numberFormat: "comma-dot", pricesIncludeTax: true, cashRounding: 0,
};
const NIO = { currency: "NIO", changeCurrency: "NIO" };
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;
let rice: Product;

const line = (extra: Partial<OpenLineInput> = {}): OpenLineInput => ({
  id: crypto.randomUUID(), productId: rice.id, name: "", price: 0, taxId: null, quantity: 1000, ...extra,
});
async function openSale(lines = [line()], slot = 1): Promise<string> {
  const id = crypto.randomUUID();
  await store.sales.saveOpen({ id, slot, lines });
  return id;
}
/** Everything that must be true of the finished sales, at any moment. */
async function checkBooks(db: NodeSqliteDriver) {
  expect(await db.all(`PRAGMA integrity_check`)).toEqual([{ integrity_check: "ok" }]);
  expect(await db.all(`PRAGMA foreign_key_check`)).toEqual([]);
  expect(await db.all(`SELECT s.id FROM sales s WHERE
    s.total <> (SELECT SUM(total) FROM sale_lines WHERE sale_id = s.id) OR s.tax <> (SELECT SUM(tax) FROM sale_lines WHERE sale_id = s.id)
    OR s.total + s.rounding <> (SELECT SUM(CASE kind WHEN 'received' THEN base_amount ELSE -base_amount END) FROM payments WHERE sale_id = s.id)
    OR NOT EXISTS (SELECT 1 FROM sale_lines WHERE sale_id = s.id) OR NOT EXISTS (SELECT 1 FROM payments WHERE sale_id = s.id)
    OR EXISTS (SELECT 1 FROM open_sales WHERE id = s.id)`)).toEqual([]);
  expect(await db.all(`SELECT COUNT(*) - COALESCE(MAX(number), 0) AS gap FROM sales`)).toEqual([{ gap: 0 }]);
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  path = join(folder, "test.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  await store.saveBusiness(business);
  await store.cash.open(crypto.randomUUID(), [{ currency: "NIO", amount: 0 }]);
  rice = await store.saveProduct({ name: "Arroz", code: "1", categoryId: null, taxId: null, cost: 1700, price: 2200 });
});
afterEach(() => {
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

describe("upgrade", () => {
  it("keeps the data of the first version", async () => {
    const old = new NodeSqliteDriver(join(folder, "old.db"));
    await migrate(old, MIGRATIONS.slice(0, 1));
    await old.batch([{ sql: `INSERT INTO business (id, name, phone, address, base_currency, number_format, prices_include_tax, created_at, updated_at, device_id)
      VALUES ('b', 'Vieja', '', '', 'NIO', 'comma-dot', 1, 'x', 'x', 'd')` }]);
    const upgraded = await Store.open(old);
    expect(await upgraded.getBusiness()).toMatchObject({ name: "Vieja", cashRounding: 0 });
    expect(await upgraded.sales.listOpen()).toEqual([]);
    old.close();
  });
});

describe("open sales", () => {
  it("survive closing the program, in order", async () => {
    const free = line({ productId: null, name: " Hielo ", price: 1500, quantity: 2000 });
    const first = await openSale([line({ quantity: 3000 }), free]);
    const second = await openSale([], 2);
    driver.close();
    driver = new NodeSqliteDriver(path);
    store = await Store.open(driver);
    const sales = await store.sales.listOpen();
    expect(sales.map((s) => [s.id, s.slot])).toEqual([[first, 1], [second, 2]]);
    expect(sales[0]!.lines).toMatchObject([
      { productId: rice.id, name: "Arroz", price: 2200, cost: 1700, quantity: 3000 },
      { productId: null, name: "Hielo", price: 1500, cost: null, quantity: 2000 },
    ]);
  });
  it("follow the price of the product, and stay when it is removed", async () => {
    await openSale();
    await store.saveProduct({ ...rice, price: 2500 }, rice.id);
    await store.deleteProduct(rice.id);
    expect((await store.sales.listOpen())[0]!.lines[0]).toMatchObject({ price: 2500 });
  });
  it("keep the last of many quick saves", async () => {
    const mine = line();
    const id = crypto.randomUUID();
    await Promise.all([1, 2, 3, 4, 5].map((n) => store.sales.saveOpen({ id, slot: 1, lines: [{ ...mine, quantity: n * 1000 }] })));
    expect((await store.sales.listOpen())[0]!.lines).toMatchObject([{ quantity: 5000 }]);
  });
  it("change a price outside the catalog together with the main currency", async () => {
    await store.deleteProduct(rice.id);
    await openSale([line({ productId: null, name: "Hielo", price: 1500 }), line({ productId: null, name: "Dulce", price: 30 })]);
    const pesos = { ...business, baseCurrency: "CLP" };
    await expect(store.saveBusiness(pesos)).rejects.toMatchObject({ reason: "currency_change" });
    await store.saveBusiness(pesos, { keepPriceNumbers: true });
    expect((await store.sales.listOpen())[0]!.lines).toMatchObject([{ price: 15 }, { price: 1 }]);
  });
  it("can be discarded", async () => {
    await store.sales.discardOpen(await openSale());
    expect(await store.sales.listOpen()).toEqual([]);
    expect(await driver.all(`SELECT * FROM open_sale_lines`)).toEqual([]);
  });
});

describe("finishing a sale", () => {
  it("saves lines, payment and change, and closes the open one", async () => {
    const taxId = await store.saveTax({ name: "IVA", rate: 15_000 });
    const id = await openSale([line({ quantity: 2000 }), line({ productId: null, name: "Hielo", price: 1150, taxId })]);
    const sale = await store.sales.complete(id, inCash({ currency: "USD", received: 500, changeCurrency: "NIO" }), 5550);
    expect(sale).toMatchObject({
      id, number: 1, baseCurrency: "NIO", secondCurrency: "USD", exchangeRate: 36_600_000, total: 5550, tax: 150, rounding: 0,
      lines: [{ name: "Arroz", price: 2200, quantity: 2000, total: 4400, tax: 0 }, { name: "Hielo", total: 1150, tax: 150 }],
      payments: [
        { kind: "received", currency: "USD", exchangeRate: 36_600_000, amount: 500, baseAmount: 18300 },
        { kind: "change", currency: "NIO", exchangeRate: 1_000_000, amount: 12750, baseAmount: 12750 },
      ],
    });
    expect(await store.sales.listOpen()).toEqual([]);
    expect(await driver.all(`SELECT cost FROM sale_lines ORDER BY position`)).toEqual([{ cost: 1700 }, { cost: null }]);
    await checkBooks(driver);
  });
  it("never charges twice", async () => {
    const id = await openSale();
    const twice = await Promise.all([5000, 5000].map((received) => store.sales.complete(id, inCash({ ...NIO, received }), 2200)));
    const later = await store.sales.complete(id, inCash({ ...NIO, received: 9000 }), 2200);
    expect([...twice, later].map((s) => s.number)).toEqual([1, 1, 1]);
    expect(await store.sales.count()).toBe(1);
    await expect(store.sales.saveOpen({ id, slot: 1, lines: [line()] })).rejects.toThrow(/already finished/);
    expect(await store.sales.listOpen()).toEqual([]);
    await checkBooks(driver);
  });
  it("charges nothing when money is missing, the sale is empty or the price changed", async () => {
    const id = await openSale();
    await expect(store.sales.complete(id, inCash({ ...NIO, received: 2199 }), 2200)).rejects.toMatchObject({ reason: "invalid" });
    await store.saveProduct({ ...rice, price: 2300 }, rice.id);
    await expect(store.sales.complete(id, inCash({ ...NIO, received: 5000 }), 2200)).rejects.toMatchObject({ reason: "sale_changed" });
    await expect(store.sales.complete(await openSale([], 2), inCash({ ...NIO, received: 0 }), 0)).rejects.toMatchObject({ reason: "invalid" });
    expect(await store.sales.count()).toBe(0);
    expect(await store.sales.listOpen()).toHaveLength(2);
  });
  it("saves nothing when any part fails, and can be tried again", async () => {
    const id = await openSale();
    await driver.batch([{ sql: `CREATE TRIGGER fail BEFORE INSERT ON payments BEGIN SELECT RAISE(ABORT, 'disk'); END` }]);
    await expect(store.sales.complete(id, inCash({ ...NIO, received: 5000 }), 2200)).rejects.toThrow();
    expect(await driver.all(`SELECT (SELECT COUNT(*) FROM sales) + (SELECT COUNT(*) FROM sale_lines) AS n`)).toEqual([{ n: 0 }]);
    expect(await store.sales.listOpen()).toHaveLength(1);
    await driver.batch([{ sql: `DROP TRIGGER fail` }]);
    expect(await store.sales.complete(id, inCash({ ...NIO, received: 5000 }), 2200)).toMatchObject({ number: 1 });
  });
  it("finds the sale when it was saved but the answer was lost", async () => {
    const id = await openSale();
    const real = driver.batch.bind(driver);
    driver.batch = async (statements) => { await real(statements); throw new Error("lost"); };
    expect(await store.sales.complete(id, inCash({ ...NIO, received: 5000 }), 2200)).toMatchObject({ number: 1, total: 2200 });
  });
  it("cannot be changed or removed afterwards", async () => {
    const id = await openSale();
    const before = await store.sales.complete(id, inCash({ ...NIO, received: 5000 }), 2200);
    for (const table of ["sales", "sale_lines", "payments"]) {
      await expect(driver.batch([{ sql: `UPDATE ${table} SET device_id = 'x'` }])).rejects.toThrow(/cannot change/);
      await expect(driver.batch([{ sql: `DELETE FROM ${table}` }])).rejects.toThrow();
    }
    await store.saveProduct({ ...rice, name: "Otro", price: 9900 }, rice.id);
    await store.saveBusiness({ ...business, baseCurrency: "HNL", exchangeRate: 24_000_000 }, { keepPriceNumbers: true });
    expect(await store.sales.get(id)).toEqual(before);
  });
});

describe("many sales", () => {
  it("balance to the cent in both currencies", async () => {
    let seed = 11;
    const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
    const drawer: Record<string, number> = { NIO: 0, USD: 0 };
    let sold = 0;
    for (let n = 0; n < 200; n++) {
      if (n % 50 === 0) await store.saveBusiness({ ...business, exchangeRate: 36_000_000 + random(1_000_000), cashRounding: [0, 25, 50, 100][n / 50]! });
      const price = 1 + random(30_000);
      const quantity = 1 + random(5);
      const total = price * quantity + 2200;
      const id = await openSale([line(), line({ productId: null, name: "Libre", price, quantity: quantity * 1000 })]);
      const currency = random(2) ? "NIO" : "USD";
      const changeCurrency = random(2) ? "NIO" : "USD";
      const received = currency === "NIO" ? total + 100 + random(50_000) : Math.ceil(total / 36) + 5 + random(5_000);
      const sale = await store.sales.complete(id, inCash({ currency, received, changeCurrency }), total);
      drawer[currency]! += received;
      drawer[changeCurrency]! -= sale.payments.find((p) => p.kind === "change")?.amount ?? 0;
      sold += total;
    }
    await checkBooks(driver);
    expect(await driver.all(`SELECT SUM(total) AS sold FROM sales`)).toEqual([{ sold }]);
    expect(await driver.all(`SELECT currency, SUM(CASE kind WHEN 'received' THEN amount ELSE -amount END) AS cash FROM payments GROUP BY currency ORDER BY currency`))
      .toEqual([{ currency: "NIO", cash: drawer.NIO }, { currency: "USD", cash: drawer.USD }]);
    expect((await store.sales.list(2)).map((s) => s.number)).toEqual([200, 199]);
  });
  it("stay fast with 100,000", async () => {
    const at = (n: number) => new Date(1.7e12 + n * 60_000).toISOString();
    await driver.batch(Array.from({ length: 100_000 }, (_, n) => ({
      sql: `INSERT INTO sales (id, number, base_currency, prices_include_tax, total, tax, rounding, shift_id, created_at, updated_at, device_id)
        VALUES (?, ?, 'NIO', 1, 100, 0, 0, (SELECT id FROM shifts), ?, ?, (SELECT value FROM local_meta WHERE key = 'device_id'))`, params: [`s${n}`, n + 1, at(n), at(n)],
    })));
    const id = await openSale();
    const start = performance.now();
    expect(await store.sales.complete(id, inCash({ ...NIO, received: 2200 }), 2200)).toMatchObject({ number: 100_001 });
    expect(await store.sales.list(50)).toHaveLength(50);
    expect(await store.sales.count()).toBe(100_001);
    expect(performance.now() - start).toBeLessThan(300);
  });
});

describe("power cut while charging", () => {
  it("leaves every sale complete or not made, and keeps every confirmed one", async () => {
    driver.close();
    for (let round = 0; round < 6; round++) {
      const child = spawn(process.execPath, [fileURLToPath(new URL("./sale-writer.ts", import.meta.url)), path]);
      let output = "";
      let errors = "";
      child.stdout.on("data", (chunk) => (output += chunk));
      child.stderr.on("data", (chunk) => (errors += chunk));
      const closed = new Promise((resolve) => child.once("close", resolve));
      await Promise.race([closed, new Promise<void>((resolve) => child.stdout.once("data", () => setTimeout(resolve, 40 + round * 37)))]);
      child.kill("SIGKILL");
      await closed;
      const confirmed = output.split("\n").slice(0, -1);
      expect(confirmed.length, errors).toBeGreaterThan(0);
      const check = new NodeSqliteDriver(path);
      await checkBooks(check);
      const ids = new Set((await check.all<{ id: string }>(`SELECT id FROM sales`)).map((s) => s.id));
      expect(confirmed.filter((id) => !ids.has(id))).toEqual([]);
      check.close();
    }
  });
});
