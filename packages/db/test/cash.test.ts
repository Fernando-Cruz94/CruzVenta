import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inCash } from "@cruzventa/core";
import type { CashCount } from "@cruzventa/core";
import { migrate, MIGRATIONS, Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business, checkDrawer } from "./helpers.ts";

const uuid = () => crypto.randomUUID();
const count = (currency: string, other: number): CashCount => ({ currency, pieces: [], other });
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;

async function sell(price: number, currency = "NIO", received = price, changeCurrency = "NIO") {
  const id = uuid();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: uuid(), productId: null, name: "Libre", price, taxId: null, quantity: 1000 }] });
  return store.sales.complete(id, inCash({ currency, received, changeCurrency }), price);
}
const start = (nio = 50_000, usd = 1_000) => store.cash.open(uuid(), [{ currency: "NIO", amount: nio }, { currency: "USD", amount: usd }]);

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  path = join(folder, "test.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  await store.saveBusiness(business);
});
afterEach(() => {
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

describe("a shift", () => {
  it("adds up opening, sales, money in and out, and an exchange", async () => {
    const shift = await start();
    await sell(10_600, "USD", 500);
    await sell(2_200, "NIO", 5_000);
    await store.cash.move(uuid(), { kind: "in", reason: "change", currency: "NIO", amount: 20_000, note: "" });
    await store.cash.move(uuid(), { kind: "out", reason: "other", currency: "NIO", amount: 3_000, note: " Hielo " });
    await store.cash.exchange(uuid(), { currency: "USD", amount: 1_000 }, { currency: "NIO", amount: 36_000 });
    expect(await store.cash.report(shift.id)).toBeNull();
    const nio = 50_000 - 7_700 + 2_200 + 20_000 - 3_000 + 36_000;
    const report = await store.cash.close(shift.id, [
      { currency: "NIO", pieces: [{ value: 10_000, quantity: 9 }, { value: 500, quantity: 0 }], other: nio - 90_000 - 100 }, count("USD", 500),
    ], " Todo bien ");
    expect(report).toMatchObject({
      number: 1, note: "Todo bien", salesCount: 2, currencies: [
        { currency: "NIO", opening: 50_000, sales: -5_500, in: 56_000, out: 3_000, expected: nio, counted: nio - 100 },
        { currency: "USD", opening: 1_000, sales: 500, in: 0, out: 1_000, expected: 500, counted: 500 },
      ],
    });
    expect(report.movements.map((m) => [m.kind, m.reason, m.currency, m.note])).toEqual([
      ["opening", "opening", "NIO", ""], ["opening", "opening", "USD", ""], ["in", "change", "NIO", ""], ["out", "other", "NIO", "Hielo"],
      ["out", "exchange", "USD", ""], ["in", "exchange", "NIO", ""]]);
    expect(await store.cash.current()).toBeNull();
    expect(await store.cash.listClosed(5)).toMatchObject([{ id: shift.id, differences: [{ currency: "NIO", amount: -100 }, { currency: "USD", amount: 0 }] }]);
    expect(await store.cash.lastCounted()).toEqual([{ currency: "NIO", amount: nio - 100 }, { currency: "USD", amount: 500 }]);
    await checkDrawer(driver);
  });
  it("is needed to charge, and a finished one takes no more money", async () => {
    await expect(sell(100)).rejects.toMatchObject({ reason: "no_shift" });
    expect(await store.sales.count()).toBe(0);
    const shift = await start();
    await store.cash.close(shift.id, [count("NIO", 0), count("USD", 0)], "");
    await expect(sell(100)).rejects.toMatchObject({ reason: "no_shift" });
    await expect(store.cash.move(uuid(), { kind: "in", reason: "owner", currency: "NIO", amount: 1, note: "" })).rejects.toMatchObject({ reason: "no_shift" });
    const direct = `INSERT INTO cash_movements VALUES ('x', '${shift.id}', 'in', 'owner', '', NULL, 'NIO', 1, 'x', 'x', 'd')`;
    await expect(driver.batch([{ sql: direct }])).rejects.toThrow(/no open shift/);
    await checkDrawer(driver);
  });
  it("opens once, and saves nothing twice", async () => {
    const id = uuid();
    const money = [{ currency: "NIO", amount: 100 }];
    const [first, second] = await Promise.all([store.cash.open(id, money), store.cash.open(id, money)]);
    expect(first).toEqual(second);
    await expect(start()).rejects.toMatchObject({ reason: "shift_open" });
    const move = uuid();
    const input = { kind: "out", reason: "owner", currency: "NIO", amount: 40, note: "" } as const;
    await Promise.all([store.cash.move(move, input), store.cash.move(move, input)]);
    const exchange = uuid();
    for (let n = 0; n < 2; n++) await store.cash.exchange(exchange, { currency: "NIO", amount: 36 }, { currency: "USD", amount: 1 });
    expect(await store.cash.movements(id)).toHaveLength(4);
    const closes = await Promise.all([60, 60].map((amount) => store.cash.close(id, [count("NIO", amount), count("USD", 1)], "")));
    expect(closes[1]).toEqual(closes[0]);
    expect(closes[0]!.currencies[0]).toMatchObject({ expected: 24, counted: 60 });
  });
  it("cannot be closed without counting every currency that moved", async () => {
    const shift = await start();
    await store.saveBusiness({ ...business, baseCurrency: "HNL", secondCurrency: null, exchangeRate: null });
    expect(await store.cash.currenciesToCount(shift.id, ["HNL"])).toEqual(["HNL", "NIO", "USD"]);
    for (const counts of [[], [count("NIO", 1)], [count("NIO", 1), count("USD", -1)], [count("NIO", 1), count("USD", 1), count("USD", 1)]]) {
      await expect(store.cash.close(shift.id, counts, "")).rejects.toMatchObject({ reason: "invalid" });
    }
    await expect(driver.batch([{ sql: `INSERT INTO shift_closings VALUES ('${shift.id}', '', 'x', 'x', 'd')` }])).rejects.toThrow(/not counted/);
    expect(await store.cash.current()).toEqual(shift);
    await store.cash.close(shift.id, [count("HNL", 0), count("NIO", 50_000), count("USD", 1_000)], "");
  });
  it("leaves the shift open when the count cannot be saved", async () => {
    const shift = await start();
    await driver.batch([{ sql: `CREATE TRIGGER fail BEFORE INSERT ON shift_closings BEGIN SELECT RAISE(ABORT, 'disk'); END` }]);
    await expect(store.cash.close(shift.id, [count("NIO", 1), count("USD", 1)], "")).rejects.toThrow(/disk/);
    expect(await driver.all(`SELECT * FROM shift_counts`)).toEqual([]);
    expect(await store.cash.current()).toEqual(shift);
  });
  it("cannot be changed afterwards", async () => {
    const shift = await start();
    await store.cash.close(shift.id, [{ currency: "NIO", pieces: [{ value: 100, quantity: 1 }], other: 0 }, count("USD", 0)], "");
    for (const table of ["shifts", "shift_closings", "cash_movements", "shift_counts", "shift_count_pieces"]) {
      await expect(driver.batch([{ sql: `UPDATE ${table} SET device_id = 'x'` }])).rejects.toThrow(/cannot change/);
      await expect(driver.batch([{ sql: `DELETE FROM ${table}` }])).rejects.toThrow(/cannot change/);
    }
  });
});

describe("upgrade", () => {
  it("keeps the sales made before shifts existed, outside every count", async () => {
    const old = new NodeSqliteDriver(join(folder, "old.db"));
    await migrate(old, MIGRATIONS.slice(0, 2));
    await old.batch([
      { sql: `INSERT INTO business VALUES ('b', 'Vieja', '', '', 'NIO', NULL, NULL, 'comma-dot', 1, 'x', 'x', NULL, 'd', 0)` },
      { sql: `INSERT INTO sales VALUES ('s', 1, 'NIO', NULL, NULL, 1, 100, 0, 0, 'x', 'x', 'd')` },
      { sql: `INSERT INTO payments VALUES ('p', 's', 'received', 'cash', 'NIO', 1000000, 100, 100, 'x', 'x', 'd')` },
    ]);
    const upgraded = await Store.open(old);
    expect(await upgraded.sales.list(5)).toMatchObject([{ id: "s", total: 100 }]);
    const shift = await upgraded.cash.open(uuid(), [{ currency: "NIO", amount: 5 }]);
    expect((await upgraded.cash.close(shift.id, [count("NIO", 5)], "")).currencies).toMatchObject([{ sales: 0, expected: 5 }]);
    old.close();
  });
});

describe("50 sales in several shifts", () => {
  it("balance to the cent in both currencies", async () => {
    let seed = 7;
    const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
    const drawer = { NIO: 0, USD: 0 };
    type Code = keyof typeof drawer;
    const pick = (): Code => (random(2) ? "NIO" : "USD");
    for (let shiftNumber = 1; shiftNumber <= 5; shiftNumber++) {
      await store.saveBusiness({ ...business, exchangeRate: 36_000_000 + random(1_000_000), cashRounding: random(2) * 50 });
      const opening = { NIO: random(90_000), USD: random(5_000) };
      const shift = await start(opening.NIO, opening.USD);
      Object.assign(drawer, opening);
      for (let n = 0; n < 10; n++) {
        const price = 100 + random(40_000);
        const currency = pick();
        const back = pick();
        const received = currency === "NIO" ? price + 100 + random(20_000) : Math.ceil(price / 36) + 5 + random(3_000);
        const sale = await sell(price, currency, received, back);
        drawer[currency] += received;
        drawer[back] -= sale.payments.find((p) => p.kind === "change")?.amount ?? 0;
        const amount = 1 + random(9_000);
        const code = pick();
        const kind = random(2) ? "in" : "out";
        await store.cash.move(uuid(), { kind, reason: "owner", currency: code, amount, note: "" });
        drawer[code] += kind === "in" ? amount : -amount;
      }
      await store.cash.exchange(uuid(), { currency: "NIO", amount: 3_600 }, { currency: "USD", amount: 100 });
      drawer.NIO -= 3_600; drawer.USD += 100;
      const report = await store.cash.close(shift.id, [count("NIO", 777), count("USD", 0)], "");
      expect(report.currencies.map((c) => c.expected)).toEqual([drawer.NIO, drawer.USD]);
      expect(report.currencies.every((c) => c.opening + c.sales + c.in - c.out === c.expected)).toBe(true);
      expect(report).toMatchObject({ number: shiftNumber, salesCount: 10 });
    }
    expect(await store.sales.count()).toBe(50);
    await checkDrawer(driver);
  });
});

describe("power cut while the drawer is in use", () => {
  it("leaves every record complete or not made, and keeps every confirmed one", async () => {
    driver.close();
    for (let round = 0; round < 6; round++) {
      const child = spawn(process.execPath, [fileURLToPath(new URL("./cash-writer.ts", import.meta.url)), path]);
      let output = "";
      let errors = "";
      child.stdout.on("data", (chunk) => (output += chunk));
      child.stderr.on("data", (chunk) => (errors += chunk));
      const closed = new Promise((resolve) => child.once("close", resolve));
      await Promise.race([closed, new Promise<void>((resolve) => child.stdout.once("data", () => setTimeout(resolve, 40 + round * 41)))]);
      child.kill("SIGKILL");
      await closed;
      const confirmed = output.split("\n").slice(0, -1);
      expect(confirmed.length, errors).toBeGreaterThan(0);
      const check = new NodeSqliteDriver(path);
      await checkDrawer(check);
      const ids = new Set((await check.all<{ id: string }>(`SELECT shift_id AS id FROM shift_closings UNION SELECT id FROM sales UNION SELECT id FROM cash_movements`)).map((r) => r.id));
      expect(confirmed.filter((id) => !ids.has(id))).toEqual([]);
      check.close();
    }
  });
});
