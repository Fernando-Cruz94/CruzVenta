import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inCash, type Method, type Product, type Tender } from "@cruzventa/core";
import { backOptions, itemsLeft, migrate, MIGRATIONS, refundAmounts, Store, type BackTo, type RefundItem, type SaleDetail } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business, checkDrawer, checkRefunds, checkReports } from "./helpers.ts";

const uuid = () => crypto.randomUUID();
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;
let beans: Product;
let shift: string;
const by = (method: Method, amount: number, currency = "NIO", reference = ""): Tender => ({ method, currency, amount, reference });
async function openSale(quantity: number, product = beans) {
  const id = uuid();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: uuid(), productId: product.id, name: "", price: 0, taxId: null, quantity }] });
  return id;
}
const sell = async (quantity: number, tenders: Tender[], product = beans) =>
  store.sales.complete(await openSale(quantity, product), { tenders, changeCurrency: "NIO" }, (product.price * quantity) / 1000);
async function giveBack(sale: SaleDetail, quantity: number | "all", to: BackTo | null = null) {
  const fresh = (await store.sales.get(sale.id))!;
  const items: RefundItem[] = quantity === "all" ? itemsLeft(fresh) : [{ lineId: fresh.lines[0]!.id, quantity, damaged: false }];
  const amounts = refundAmounts(fresh, items, (await store.getBusiness())!, "NIO", to);
  return store.refunds.save(uuid(), sale.id, { kind: quantity === "all" ? "cancel" : "return", reason: "mistake", note: "", currency: "NIO", back: to, items }, amounts?.amount ?? 0, amounts?.back?.amount ?? 0);
}
const drawer = async (currency: string) => (await driver.all<{ sum: number }>(`SELECT COALESCE(SUM(amount), 0) AS sum FROM drawer WHERE currency = ?`, [currency]))[0]!.sum;
async function checkAll() {
  await checkDrawer(driver);
  await checkRefunds(driver);
  await checkReports(driver, store);
}
const count = (NIO: number, USD: number) => store.cash.close(shift, [{ currency: "NIO", pieces: [], other: NIO }, { currency: "USD", pieces: [], other: USD }], "");

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  path = join(folder, "test.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  await store.saveBusiness(business);
  shift = uuid();
  await store.cash.open(shift, [{ currency: "NIO", amount: 0 }, { currency: "USD", amount: 0 }]);
  beans = await store.saveProduct({ name: "Frijol", code: null, categoryId: null, taxId: null, cost: 1000, price: 2000 });
});
afterEach(() => {
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

/** Nothing came in for orders. */
const none = { advances: 0, advancesBack: 0 };

describe("cards, transfers and combined payments", () => {
  it("keeps how it was paid, and only the cash is in the drawer", async () => {
    const card = await sell(5000, [by("card", 10_000, "NIO", " 0045 ")]);
    expect(card).toMatchObject({ rounding: 0, payments: [{ kind: "received", method: "card", amount: 10_000, reference: "0045" }] });
    expect(await drawer("NIO")).toBe(0);
    const mixed = await sell(20_000, [by("cash", 500, "USD"), by("card", 10_000), by("cash", 20_000)]);
    expect(mixed.payments.map(({ kind, method, currency, amount }) => [kind, method, currency, amount])).toEqual(
      [["received", "cash", "USD", 500], ["received", "card", "NIO", 10_000], ["received", "cash", "NIO", 20_000], ["change", "cash", "NIO", 8300]]);
    expect([await drawer("NIO"), await drawer("USD")]).toEqual([11_700, 500]);
    await sell(5000, [by("transfer", 274, "USD")]);
    const report = await count(11_700, 500);
    expect(report.currencies.map((row) => row.counted - row.expected)).toEqual([0, 0]);
    expect(report.others).toEqual([
      { method: "card", currency: "NIO", count: 2, sales: 20_000, refunds: 0, ...none }, { method: "transfer", currency: "USD", count: 1, sales: 274, refunds: 0, ...none }]);
    await checkAll();
  });

  it("refuses to charge more than needed to a card, or to keep its number", async () => {
    const id = await openSale(1000);
    for (const tenders of [[by("card", 2001)], [by("card", 1999)], [by("card", 2000, "NIO", "4242424242424242")], [by("card", 2000), by("cash", 100)], []]) {
      await expect(store.sales.complete(id, { tenders, changeCurrency: "NIO" }, 2000)).rejects.toMatchObject({ reason: "invalid" });
    }
    expect(await store.sales.count()).toBe(0);
    const [sale] = await Promise.all([1, 2].map(() => store.sales.complete(id, { tenders: [by("card", 2000)], changeCurrency: "NIO" }, 2000)));
    expect(sale!.payments).toHaveLength(1);
    await expect(driver.batch([{ sql: `INSERT INTO payments SELECT 'x', sale_id, 'change', method, currency, exchange_rate, 1, 1, created_at, updated_at, device_id, '', NULL FROM payments` }])).rejects.toThrow("Change is always cash");
  });

  it("gives back to the card up to what was paid with it, and the rest in cash", async () => {
    const sale = await sell(10_000, [by("card", 12_000), by("cash", 10_000)]);
    expect(await drawer("NIO")).toBe(8000);
    const to: BackTo = { method: "card", currency: "NIO" };
    const part = await giveBack(sale, 2000, to);
    expect(part.refunds).toMatchObject([{ amount: 0, total: 4000, back: { method: "card", amount: 4000, base: 4000 } }]);
    expect(backOptions(part)).toMatchObject([{ method: "card", amount: 8000 }]);
    const all = await giveBack(sale, "all", to);
    expect(all.refunds[1]).toMatchObject({ amount: 8000, total: 16_000, back: { amount: 8000 } });
    expect([all.cancelled, backOptions(all), await drawer("NIO")]).toEqual([true, [], 0]);
    const report = await count(0, 0);
    expect(report.others).toEqual([{ method: "card", currency: "NIO", count: 1, sales: 12_000, refunds: 12_000, ...none }]);
    await checkAll();
  });

  it("gives back cash for a card sale, and never to a card that was not used", async () => {
    const sale = await sell(1000, [by("card", 2000)]);
    await expect(giveBack(sale, "all", { method: "transfer", currency: "NIO" })).rejects.toMatchObject({ reason: "invalid" });
    await store.cash.move(uuid(), { kind: "in", reason: "change", currency: "NIO", amount: 5000, note: "" });
    await giveBack(sale, "all");
    expect(await drawer("NIO")).toBe(3000);
    const cash = await sell(1000, [by("cash", 2000)]);
    await expect(giveBack(cash, "all", { method: "card", currency: "NIO" })).rejects.toMatchObject({ reason: "invalid" });
    await expect(driver.batch([{ sql: `INSERT INTO refunds SELECT 'x', '${cash.id}', shift_id, 'return', reason, note, 0, 0, method, currency, exchange_rate, 0, 0, created_at, updated_at, device_id, 'card', 'NIO', 5, 5 FROM refunds LIMIT 1` }]))
      .rejects.toThrow("More than what was paid that way");
    await checkAll();
  });

  it("returns dollars to an account little by little, to the last cent", async () => {
    const sale = await sell(7000, [by("transfer", 383, "USD")]);
    const to: BackTo = { method: "transfer", currency: "USD" };
    for (let n = 0; n < 6; n++) await giveBack(sale, 1000, to);
    const last = await giveBack(sale, "all", to);
    expect(last.refunds.reduce((sum, one) => sum + (one.back?.amount ?? 0), 0)).toBe(383);
    expect(await drawer("NIO")).toBe(0);
    await checkAll();
  });

  it("survives the power going out while charging and returning", async () => {
    const mine = () => fileURLToPath(new URL("./payment-writer.ts", import.meta.url));
    let done = 0;
    for (let n = 0; n < 3; n++) {
      driver.close();
      const child = spawn(process.execPath, [mine(), path], { stdio: ["ignore", "pipe", "inherit"] });
      const saved: string[] = [];
      await new Promise<void>((resolve) => {
        child.stdout.on("data", (chunk: Buffer) => { saved.push(...chunk.toString().split("\n").filter(Boolean)); if (saved.length > 6 + n * 3) child.kill("SIGKILL"); });
        child.on("close", () => resolve());
      });
      driver = new NodeSqliteDriver(path);
      store = await Store.open(driver);
      const found = await driver.all<{ id: string }>(`SELECT id FROM sales UNION ALL SELECT id FROM refunds`);
      done += saved.length;
      // The last line may have been cut in half by the kill, never the record.
      for (const id of saved.filter((one) => one.length === 36)) expect(found.map((row) => row.id)).toContain(id);
      expect(found.length).toBeGreaterThanOrEqual(done - 3);
      await checkAll();
    }
  });
});

describe("reports", () => {
  const marks = (...days: number[]) => days.map((n) => new Date(Date.UTC(2026, 0, n, 6)).toISOString());
  it("adds up to the same in every part, minus what came back and with its cost", async () => {
    const category = await store.saveCategory({ name: "Granos", color: "clay" });
    const tax = await store.saveTax({ name: "IVA", rate: 15_000 });
    const rice = await store.saveProduct({ name: "Arroz", code: null, categoryId: category, taxId: tax, cost: 1500, price: 2300, unit: "lb" });
    const free = await store.saveProduct({ name: "Sin costo", code: null, categoryId: null, taxId: null, cost: 0, price: 500 });
    const sale = await sell(10_000, [by("card", 10_000), by("cash", 13_000)], rice);
    await sell(2000, [by("cash", 5000)], beans);
    await sell(1000, [by("cash", 500)], free);
    await giveBack(sale, 1333, { method: "card", currency: "NIO" });
    await giveBack(sale, 1334);
    const cancelled = await sell(1000, [by("transfer", 2000)], beans);
    await giveBack(cancelled, "all", { method: "transfer", currency: "NIO" });
    const now = Date.now();
    const span = [now - 86_400_000, now - 3_600_000, now + 86_400_000].map((at) => new Date(at).toISOString());
    const report = await store.reports.sales({ marks: span, currency: "NIO" });
    expect(report).toMatchObject({ count: 4, cancelled: 1, charged: 29_500, refunded: 8134, total: 21_366, unknown: 500, rounding: 0, currencies: ["NIO"] });
    // 7.333 lb of rice at 20.00 without tax, minus 15.00 of cost each, rounded; and two beans that leave 10.00 each.
    expect(report.profit).toBe(16_866 - report.tax - 10_999 + 4000 - 2000);
    expect(report.products.map((one) => [one.name, one.quantity])).toEqual([["Arroz", 7333], ["Frijol", 2000], ["Sin costo", 1000]]);
    expect(report.products[2]!.profit).toBeNull();
    expect(report.categories.map((one) => [one.id, one.total])).toEqual([[category, 16_866], [null, 4500]]);
    expect(report.parts.map((part) => part.total)).toEqual([0, 21_366]);
    expect(report.methods.find((one) => one.method === "transfer")!.amount).toBe(0);
    expect(await store.reports.today(span[0]!, span[2]!, "NIO")).toEqual({ count: 4, sold: { total: 21_366, tax: report.tax, profit: report.profit, unknown: 500 } });
    await checkAll();
  });

  it("puts each sale in its local day, also at half an hour from the rest of the world", async () => {
    await driver.batch([{ sql: `DROP TRIGGER sales_no_update` }]);
    for (const at of ["2026-01-02T05:59:59.999Z", "2026-01-02T06:00:00.000Z", "2026-01-03T04:29:59.999Z", "2026-01-03T04:30:00.000Z"]) {
      const { id } = await sell(1000, [by("cash", 2000)]);
      await driver.batch([{ sql: `UPDATE sales SET created_at = ? WHERE id = ?`, params: [at, id] }]);
    }
    const parts = async (list: string[]) => (await store.reports.sales({ marks: list, currency: "NIO" })).parts.map((part) => part.total);
    expect(await parts(marks(1, 2, 3))).toEqual([2000, 6000]);
    expect(await parts(["2026-01-01T04:30:00.000Z", "2026-01-02T04:30:00.000Z", "2026-01-03T04:30:00.000Z", "2026-01-04T04:30:00.000Z"])).toEqual([0, 6000, 2000]);
    expect(await store.reports.sales({ marks: marks(8, 9), currency: "NIO" })).toMatchObject({ count: 0, total: 0, profit: null, parts: [{ total: 0 }], products: [], currencies: [] });
  });

  it("hides the money from a cashier, who counts the drawer blind", async () => {
    await store.access.enable("Ana", "1111");
    const luis = await store.access.saveUser({ name: "Luis", role: "cashier", permissions: [], pin: "2222" });
    await store.access.enter(luis.id, "2222");
    await sell(1000, [by("cash", 2000)]);
    const [from, to] = [new Date(Date.now() - 1000 * 60).toISOString(), new Date(Date.now() + 60_000).toISOString()];
    expect(await store.reports.today(from, to, "NIO")).toEqual({ count: 1, sold: null });
    await expect(store.reports.sales({ marks: [from, to], currency: "NIO" })).rejects.toMatchObject({ reason: "not_allowed", detail: "costs" });
    await store.access.approve("costs", "1111");
    expect((await store.reports.sales({ marks: [from, to], currency: "NIO" })).people).toMatchObject([{ name: "Luis", total: 2000 }]);
    store.access.leave();
    await expect(store.reports.today(from, to, "NIO")).rejects.toMatchObject({ reason: "not_allowed" });
  });
});

describe("upgrade", () => {
  it("keeps the sales and returns of the version before", async () => {
    const old = new NodeSqliteDriver(join(folder, "old.db"));
    await migrate(old, MIGRATIONS.slice(0, 5));
    const at = "2026-01-02T03:04:05.678Z";
    const add = (sql: string, ...params: Array<string | number>) => ({ sql, params });
    await old.batch([
      add(`INSERT INTO local_meta VALUES ('device_id', 'd')`),
      add(`INSERT INTO business (id, name, phone, address, base_currency, number_format, prices_include_tax, created_at, updated_at, device_id) VALUES ('b', 'Vieja', '', '', 'NIO', 'comma-dot', 1, ?, ?, 'd')`, at, at),
      add(`INSERT INTO shifts VALUES ('t', 1, ?, ?, 'd')`, at, at),
      add(`INSERT INTO sales (id, number, base_currency, prices_include_tax, total, tax, rounding, shift_id, created_at, updated_at, device_id) VALUES ('s', 1, 'NIO', 1, 2000, 0, 0, 't', ?, ?, 'd')`, at, at),
      add(`INSERT INTO sale_lines (id, sale_id, position, name, price, quantity, tax_rate, tax, total, created_at, updated_at, device_id) VALUES ('l', 's', 0, 'x', 1000, 2000, 0, 0, 2000, ?, ?, 'd')`, at, at),
      add(`INSERT INTO payments VALUES ('p', 's', 'received', 'cash', 'NIO', 1000000, 2000, 2000, ?, ?, 'd')`, at, at),
      add(`INSERT INTO refunds VALUES ('r', 's', 't', 'return', 'mistake', '', 1000, 0, 'cash', 'NIO', 1000000, 1000, 1000, ?, ?, 'd')`, at, at),
      add(`INSERT INTO refund_lines VALUES ('i', 'r', 'l', 1000, 1000, 0, 0, ?, ?, 'd')`, at, at),
    ]);
    const upgraded = await Store.open(old);
    expect(await upgraded.getBusiness()).toMatchObject({ name: "Vieja", ticketMessage: "" });
    const sale = (await upgraded.sales.get("s"))!;
    expect(sale).toMatchObject({ refunded: 1000, payments: [{ method: "cash", reference: "" }], refunds: [{ amount: 1000, back: null }] });
    expect(backOptions(sale)).toEqual([]);
    await upgraded.refunds.save(uuid(), "s", { kind: "cancel", reason: "mistake", note: "", currency: "NIO", items: [] }, 1000);
    const report = await upgraded.cash.close("t", [{ currency: "NIO", pieces: [], other: 0 }], "");
    expect(report).toMatchObject({ others: [], currencies: [{ sales: 2000, refunds: 2000, expected: 0 }] });
    expect(await upgraded.reports.sales({ marks: ["2026-01-02T00:00:00.000Z", "2026-01-03T00:00:00.000Z"], currency: "NIO" })).toMatchObject({ count: 1, total: 1000, unknown: 1000, profit: null, people: [{ name: null }] });
    old.close();
  });

  it("keeps the ticket message when something else is saved", async () => {
    await store.saveBusiness({ ...business, ticketMessage: "  ¡Gracias!  " });
    expect(await store.saveBusiness({ ...business, phone: "123" })).toMatchObject({ ticketMessage: "¡Gracias!", phone: "123" });
    await expect(store.saveBusiness({ ...business, ticketMessage: "x".repeat(201) })).rejects.toMatchObject({ reason: "invalid" });
    expect((await sell(1000, inCash({ currency: "NIO", received: 2000, changeCurrency: "NIO" }).tenders as Tender[])).payments).toHaveLength(1);
  });
});
