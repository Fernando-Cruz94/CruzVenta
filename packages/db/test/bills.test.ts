import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { amountToFinish, inCash, type Product } from "@cruzventa/core";
import { itemsLeft, migrate, MIGRATIONS, realProfit, refundAmounts, Store, type ExpenseInput, type PurchaseInput } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business, checkBills, checkDrawer, checkRefunds, checkReports } from "./helpers.ts";

const uuid = () => crypto.randomUUID();
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const always = { marks: ["2000-01-01T00:00:00.000Z", "2100-01-01T00:00:00.000Z"], currency: "NIO" };
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;
let cola: Product;
let supplier: string;
let shift: string;

const line = (total: number, quantity = 1000, product = cola, more: Partial<PurchaseInput["lines"][number]> = {}) =>
  ({ id: uuid(), productId: product.id, presentationId: null, quantity, total, startStock: false, ...more });
async function buy(lines: PurchaseInput["lines"], more: Partial<PurchaseInput> = {}) {
  const id = uuid();
  const changes = await store.bills.savePurchase(id, { supplierId: supplier, note: "", document: "", at: ago(0), dueDay: null, currency: "NIO", payment: null, lines, ...more });
  return { id, changes };
}
async function spend(total: number, more: Partial<ExpenseInput> = {}) {
  const id = uuid();
  await store.bills.saveExpense(id, { supplierId: null, category: "power", note: "", document: "", at: ago(0), dueDay: null, currency: "NIO", payment: null, total, ...more });
  return id;
}
const drawer = (amount: number, currency = "NIO") => ({ source: "drawer" as const, currency, amount });
const inDrawer = async (currency = "NIO") => (await driver.all<{ sum: number }>(`SELECT COALESCE(SUM(amount), 0) AS sum FROM drawer WHERE currency = ?`, [currency]))[0]!.sum;
const fresh = async (product = cola) => (await store.getProduct(product.id))!;
async function sell(quantity: number, product = cola) {
  const id = uuid();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: uuid(), productId: product.id, name: "", price: 0, taxId: null, quantity }] });
  const { price } = await fresh(product);
  return store.sales.complete(id, inCash({ currency: "NIO", received: (price * quantity) / 1000, changeCurrency: "NIO" }), (price * quantity) / 1000);
}
async function checkAll() {
  await checkDrawer(driver);
  await checkRefunds(driver);
  await checkReports(driver, store);
  await checkBills(driver, store);
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  path = join(folder, "test.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  await store.saveBusiness(business);
  shift = uuid();
  await store.cash.open(shift, [{ currency: "NIO", amount: 100_000 }, { currency: "USD", amount: 10_000 }]);
  cola = await store.saveProduct({ name: "Cola", code: null, categoryId: null, taxId: null, cost: 1000, price: 1500, tracked: true, startStock: 5000,
    presentations: [{ id: "box", name: "Caja", units: 24_000, price: 33_000, code: null }] });
  supplier = (await store.bills.saveSupplier({ name: "Distribuidora Ñandú", phone: "", notes: "" })).id;
});
afterEach(() => {
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

describe("purchases", () => {
  it("raises the stock, changes the cost and tells what went up", async () => {
    const { id, changes } = await buy([line(52_800, 2000, cola, { presentationId: "box" }), line(0, 2000)], { payment: drawer(52_800) });
    // 50 bottles for 528.00, two of them as a gift.
    expect(changes).toEqual([{ productId: cola.id, before: 1000, now: 1056 }]);
    expect(await fresh()).toMatchObject({ cost: 1056, stock: 55_000, price: 1500 });
    expect(await inDrawer()).toBe(47_200);
    expect(await store.bills.get(id)).toMatchObject({ owed: 0, total: 52_800, supplier: "Distribuidora Ñandú", payments: [{ source: "drawer", settled: 52_800, isOpenShift: true }], lines: [{ presentationName: "Caja", stockQuantity: 48_000 }, { cost: 1056 }] });
    expect((await store.cash.movements(shift)).at(-1)).toMatchObject({ kind: "out", reason: "supplier", note: "Distribuidora Ñandú" });
    expect((await store.stock.history(cola.id, 9))[0]).toMatchObject({ kind: "purchase", supplier: "Distribuidora Ñandú" });
    await checkAll();
  });

  it("keeps the cost of what was already sold, and of a newer invoice", async () => {
    await sell(1000);
    await buy([line(12_000, 10_000)]);
    await sell(1000);
    expect((await store.reports.sales(always)).profit).toBe(500 + 300);
    const old = await buy([line(9000, 10_000)], { at: ago(5) });
    expect(old.changes).toEqual([]);
    expect(await fresh()).toMatchObject({ cost: 1200, stock: 23_000 });
    await checkAll();
  });

  it("buys in dollars, and starts the stock of a new product", async () => {
    const rice = await store.saveProduct({ name: "Arroz", code: null, categoryId: null, taxId: null, cost: 0, price: 2000, unit: "lb" });
    const salt = await store.saveProduct({ name: "Sal", code: null, categoryId: null, taxId: null, cost: 0, price: 500 });
    const { id, changes } = await buy([line(4000, 100_000, rice, { startStock: true }), line(100, 10_000, salt)], { currency: "USD", payment: { source: "other", currency: "USD", amount: 4100 } });
    expect(changes).toEqual([]);
    expect(await fresh(rice)).toMatchObject({ cost: 1464, stock: 100_000 });
    expect(await fresh(salt)).toMatchObject({ cost: 366, stock: null });
    expect(await store.bills.get(id)).toMatchObject({ total: 4100, baseTotal: 150_060, currency: "USD" });
    expect(await inDrawer("USD")).toBe(10_000);
    // Without a cost before, cancelling leaves none.
    await store.bills.cancel(id, true);
    expect([(await fresh(rice)).cost, (await fresh(rice)).stock, (await fresh(salt)).cost]).toEqual([0, 0, 0]);
    await checkAll();
  });

  it("cancels: the goods, the money and the cost go back", async () => {
    const first = await buy([line(12_000, 10_000)], { at: ago(3) });
    const second = await buy([line(13_000, 10_000)], { payment: drawer(5000), at: ago(2) });
    const third = await buy([line(14_000, 10_000)], { at: ago(1) });
    await store.bills.cancel(second.id, true, "Repetida");
    expect(await fresh()).toMatchObject({ cost: 1400, stock: 25_000 });
    expect(await inDrawer()).toBe(100_000);
    await store.bills.cancel(third.id, true);
    expect((await fresh()).cost).toBe(1200);
    await store.bills.cancel(first.id, true);
    await store.bills.cancel(first.id, true);
    expect(await fresh()).toMatchObject({ cost: 1000, stock: 5000 });
    expect(await store.bills.get(second.id)).toMatchObject({ cancelled: true, owed: 0, cancelNote: "Repetida", payments: [{ undoneAt: expect.any(String) }] });
    await expect(store.bills.addPayment(uuid(), first.id, drawer(100))).rejects.toMatchObject({ reason: "bill_changed" });
    expect((await store.bills.owed("2026-12-26")).totals).toEqual([]);
    await checkAll();
  });

  it("does not touch a cost changed by hand, and can leave the money out of the drawer", async () => {
    const { id } = await buy([line(12_000, 10_000)], { payment: drawer(12_000) });
    await store.saveProduct({ ...(await fresh()), cost: 1111 }, cola.id);
    await sell(8000);
    await store.bills.cancel(id, false);
    expect(await fresh()).toMatchObject({ cost: 1111, stock: -3000 });
    // Eight were sold for 120.00 and the 120.00 of the purchase did not come back.
    expect(await inDrawer()).toBe(100_000);
    await checkAll();
  });

  it("refuses what does not add up, and saves nothing", async () => {
    const wrong: Array<[PurchaseInput["lines"], Partial<PurchaseInput>]> = [
      [[], {}], [[line(100, 0)], {}], [[line(-1)], {}], [[line(100)], { currency: "EUR" }], [[line(100)], { payment: drawer(101) }],
      [[line(100)], { supplierId: null }], [[line(100)], { dueDay: "2026-02-30" }], [[line(100)], { at: "ayer" }], [[line(100, 1000, cola, { presentationId: "x" })], {}],
      [[line(100, 1000, { ...cola, id: "x" })], {}], [[line(99_999_999_999), line(1)], {}],
    ];
    for (const [lines, more] of wrong) await expect(buy(lines, more)).rejects.toMatchObject({ reason: expect.stringMatching(/invalid|not_found/) });
    expect(await store.bills.list({ limit: 9 })).toEqual([]);
    expect(await fresh()).toMatchObject({ cost: 1000, stock: 5000 });
    // Buying at the market, paid at once, needs no supplier.
    await buy([line(100)], { supplierId: null, payment: drawer(100) });
    // A retry after losing the answer does not repeat it.
    const input: PurchaseInput = { supplierId: supplier, note: "", document: "", at: ago(0), dueDay: null, currency: "NIO", payment: drawer(100), lines: [line(100)] };
    const id = uuid();
    await store.setPreference("purchase_draft", "x");
    await Promise.all([store.bills.savePurchase(id, input), store.bills.savePurchase(id, input)]);
    expect(await store.getPreference("purchase_draft")).toBeNull();
    expect(await store.bills.list({ limit: 9 })).toHaveLength(2);
    expect(await inDrawer()).toBe(99_800);
    await checkAll();
  });

  it("compares suppliers and changes prices", async () => {
    const other = (await store.bills.saveSupplier({ name: "Mercado", phone: "", notes: "" })).id;
    await buy([line(12_000, 10_000)], { at: ago(3) });
    await buy([line(27_000, 1000, cola, { presentationId: "box" })], { at: ago(1), supplierId: other });
    const bad = await buy([line(1, 1000)]);
    await store.bills.cancel(bad.id, true);
    expect((await store.bills.prices(cola.id, 9)).map(({ supplier: name, cost, quantity }) => [name, cost, quantity])).toEqual([["Mercado", 1125, 24_000], ["Distribuidora Ñandú", 1200, 10_000]]);
    await store.setPrices([{ productId: cola.id, presentationId: null, price: 1700 }, { productId: cola.id, presentationId: "box", price: 36_000 }]);
    expect([(await fresh()).price, (await store.presentations(cola.id))[0]!.price]).toEqual([1700, 36_000]);
    await expect(store.setPrices([{ productId: cola.id, presentationId: "x", price: 1 }])).rejects.toMatchObject({ reason: "not_found" });
  });
});

describe("what is owed", () => {
  it("is paid in parts and in either currency, from the drawer or not", async () => {
    const { id } = await buy([line(10_000, 10_000)], { currency: "USD", payment: { source: "other", currency: "NIO", amount: 36_600 }, dueDay: "2026-12-20" });
    expect(await store.bills.owed("2026-12-26")).toEqual({ totals: [{ currency: "USD", amount: 9000 }], late: 1, soon: 0 });
    const pay = uuid();
    await store.bills.addPayment(pay, id, drawer(2000, "USD"));
    await store.bills.addPayment(pay, id, drawer(2000, "USD"));
    await expect(store.bills.addPayment(uuid(), id, drawer(7001, "USD"))).rejects.toMatchObject({ reason: "invalid" });
    await store.saveBusiness({ ...business, exchangeRate: 37_000_000 });
    await store.bills.addPayment(uuid(), id, drawer(amountToFinish(7000, "USD", "NIO", { ...business, exchangeRate: 37_000_000 })!));
    expect(await store.bills.get(id)).toMatchObject({ owed: 0, baseTotal: 366_000 });
    await expect(store.bills.addPayment(uuid(), id, drawer(1))).rejects.toMatchObject({ reason: "bill_changed" });
    await expect(driver.batch([{ sql: `INSERT INTO bill_payments SELECT 'x', bill_id, 'other', NULL, currency, exchange_rate, 1, 1, created_at, updated_at, device_id FROM bill_payments LIMIT 1` }])).rejects.toThrow("More than what is owed");
    await store.bills.undoPayment(pay, true);
    expect((await store.bills.get(id))!.owed).toBe(2000);
    expect([await inDrawer("USD"), await inDrawer()]).toEqual([10_000, 100_000 - 259_000]);
    await expect(driver.batch([{ sql: `INSERT INTO bill_cancellations VALUES (?, '', 'a', 'a', 'd')`, params: [id] }])).rejects.toThrow("It still has payments");
    await checkAll();
  });

  it("orders by what is due first, and keeps a supplier while something is owed", async () => {
    const make = async (dueDay: string | null) => (await buy([line(100)], { dueDay })).id;
    const [none, later, sooner] = [await make(null), await make("2027-01-20"), await make("2026-12-30")];
    expect((await store.bills.list({ owed: true, limit: 9 })).map((bill) => bill.id)).toEqual([sooner, later, none]);
    expect(await store.bills.owed("2026-12-26")).toMatchObject({ late: 0, soon: 1 });
    await expect(store.bills.removeSupplier(supplier)).rejects.toMatchObject({ reason: "supplier_owed" });
    for (const id of [none, later, sooner]) await store.bills.addPayment(uuid(), id, drawer(100));
    await store.bills.removeSupplier(supplier);
    expect(await store.bills.suppliers()).toEqual([]);
    expect((await store.bills.get(none))!.supplier).toBe("Distribuidora Ñandú");
    await expect(buy([line(100)])).rejects.toMatchObject({ reason: "not_found" });
  });

  it("puts money back only in an open shift, without changing a finished count", async () => {
    const id = await spend(3000, { payment: drawer(3000) });
    const report = await store.cash.close(shift, [{ currency: "NIO", pieces: [], other: 97_000 }, { currency: "USD", pieces: [], other: 10_000 }], "");
    expect(report.currencies[0]).toMatchObject({ out: 3000, expected: 97_000 });
    expect((await store.bills.get(id))!.payments[0]!.isOpenShift).toBe(false);
    await expect(store.bills.cancel(id, true)).rejects.toMatchObject({ reason: "no_shift" });
    await expect(spend(100, { payment: drawer(100) })).rejects.toMatchObject({ reason: "no_shift" });
    await spend(100, { payment: { source: "other", currency: "NIO", amount: 100 } });
    await store.bills.cancel(id, false);
    expect(await store.cash.report(shift)).toEqual(report);
    await checkAll();
  });
});

describe("expenses and the real profit", () => {
  it("takes away expenses, waste and what the house used", async () => {
    await sell(3000);
    await store.stock.move(uuid(), { productId: cola.id, kind: "waste", reason: "damaged", note: "", quantity: 1000 });
    await store.stock.move(uuid(), { productId: cola.id, kind: "house", reason: null, note: "", quantity: 2000 });
    await spend(300, { payment: drawer(300) });
    await spend(200, { category: "rent" });
    await spend(10, { currency: "USD" });
    const oops = await spend(999);
    await store.bills.cancel(oops, true);
    await spend(5000, { at: "1999-12-31T12:00:00.000Z" });
    await buy([line(1000, 1000)]);
    const report = await store.reports.sales(always);
    expect(report).toMatchObject({ profit: 1500, waste: 1000, house: 2000, lossesUnknown: 0, expenses: [{ category: "power", amount: 666 }, { category: "rent", amount: 200 }] });
    expect(realProfit(report)).toBe(1500 - 866 - 3000);
    await store.bills.cancel((await store.bills.list({ kind: "expense", limit: 99 })).at(-1)!.id, true);
    await checkAll();
  });

  it("counts what came back damaged as a loss, also without stock", async () => {
    const free = await store.saveProduct({ name: "Pan", code: null, categoryId: null, taxId: null, cost: 333, price: 500 });
    for (const product of [cola, free]) {
      const sale = await sell(3000, product);
      const items = itemsLeft(sale).map((item) => ({ ...item, quantity: 1000, damaged: true }));
      await store.refunds.save(uuid(), sale.id, { kind: "return", reason: "damaged", note: "", currency: "NIO", items }, refundAmounts(sale, items, (await store.getBusiness())!, "NIO")!.amount);
    }
    const report = await store.reports.sales(always);
    // Two of each were sold and one of each was lost.
    expect([report.profit, report.waste, realProfit(report)]).toEqual([1000 + 334, 1333, 1]);
    await checkAll();
  });

  it("does not guess when a cost is missing", () => {
    const zero = { expenses: [], waste: 0, house: 0 };
    expect(realProfit({ profit: null, unknown: 100, ...zero })).toBeNull();
    expect(realProfit({ profit: null, unknown: 0, ...zero, expenses: [{ category: "rent", amount: 100 }] })).toBe(-100);
  });

  it("reminds every month until it is written down or skipped", async () => {
    const at = "2026-11-15T18:00:00.000Z";
    await spend(5000, { category: "rent", note: "Alquiler", at, repeat: { day: 15 } });
    expect(await store.bills.reminders("2026-12-14")).toEqual([]);
    const [due] = await store.bills.reminders("2026-12-15");
    expect(due).toMatchObject({ note: "Alquiler", amount: 5000, month: "2026-12", dueOn: "2026-12-15" });
    const december = await spend(5500, { category: "rent", note: "Alquiler", at: "2026-12-16T18:00:00.000Z", repeat: { id: due!.id, month: due!.month } });
    expect(await store.bills.reminders("2026-12-26")).toEqual([]);
    expect(await store.bills.recurring()).toMatchObject([{ amount: 5500, day: 15 }]);
    await expect(spend(5500, { repeat: { id: due!.id, month: due!.month } })).rejects.toThrow();
    await store.bills.cancel(december, true);
    expect(await store.bills.reminders("2026-12-26")).toHaveLength(1);
    await store.bills.skipReminder(due!.id, "2026-12");
    expect(await store.bills.reminders("2026-12-26")).toEqual([]);
    expect(await store.bills.reminders("2027-01-20")).toHaveLength(1);
    await store.bills.stopRecurring(due!.id);
    expect(await store.bills.reminders("2027-01-20")).toEqual([]);
  });

  it("has its own kinds of expense, which outlive being removed", async () => {
    const id = await store.bills.saveCategory(" Bolsas ");
    expect(await store.bills.saveCategory("bolsas")).toBe(id);
    await spend(100, { category: id });
    await store.bills.removeCategory(id);
    expect(await store.bills.categories()).toEqual([]);
    expect((await store.bills.categoryNames()).get(id)).toBe("Bolsas");
    await expect(spend(100, { category: "x" })).rejects.toMatchObject({ reason: "invalid" });
    await expect(spend(0)).rejects.toMatchObject({ reason: "invalid" });
  });
});

describe("who can do it", () => {
  it("asks for the costs, for the drawer and for an owner to cancel", async () => {
    const { id } = await buy([line(100)]);
    await store.access.enable("Ana", "1111");
    const luis = await store.access.saveUser({ name: "Luis", role: "cashier", permissions: [], pin: "2222" });
    const eva = await store.access.saveUser({ name: "Eva", role: "cashier", permissions: ["costs"], pin: "3333" });
    const teo = await store.access.saveUser({ name: "Teo", role: "cashier", permissions: ["cash_out"], pin: "4444" });
    const denied = (detail: string) => ({ reason: "not_allowed", detail });
    await store.access.enter(luis.id, "2222");
    for (const work of [() => store.bills.list({ limit: 1 }), () => store.bills.suppliers(), () => store.bills.get(id), () => store.bills.owed("2026-12-26"), () => store.bills.prices(cola.id, 1), () => store.bills.reminders("2026-12-26"), () => buy([line(1)])]) {
      await expect(work()).rejects.toMatchObject(denied("costs"));
    }
    await expect(spend(100, { payment: drawer(100) })).rejects.toMatchObject(denied("cash_out"));
    // One approval is enough to write a purchase and to pay it.
    await store.access.approve("costs", "1111");
    await buy([line(100)], { payment: drawer(100) });
    await store.access.enter(eva.id, "3333");
    await buy([line(100)]);
    await expect(buy([line(100)], { payment: drawer(100) })).rejects.toMatchObject(denied("cash_out"));
    await expect(store.bills.cancel(id, true)).rejects.toMatchObject(denied("bill_cancel"));
    await store.access.enter(teo.id, "4444");
    await spend(100, { payment: drawer(100) });
    await expect(spend(100)).rejects.toMatchObject(denied("costs"));
    await expect(spend(100, { payment: drawer(50) })).rejects.toMatchObject(denied("costs"));
    expect((await store.cash.movements(shift)).map((one) => one.by)).toEqual([null, null, "Luis", "Teo"]);
    await store.access.approve("bill_cancel", "1111");
    await store.bills.cancel(id, true);
    await store.access.enter((await store.access.users())[0]!.id, "1111");
    expect((await store.access.activity({ limit: 1 }))[0]).toMatchObject({ kind: "bill_cancelled", user: "Teo", approvedBy: "Ana" });
    await checkAll();
  });
});

describe("a month in the shop", () => {
  it("balances whatever happens, in two currencies", async () => {
    let seed = 20261226;
    const random = (max: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % max; };
    const free = await store.saveProduct({ name: "Pan", code: null, categoryId: null, taxId: null, cost: 0, price: 700 });
    let [cash, dollars] = [100_000, 10_000];
    const debts = new Map<string, number>();
    const paid = new Map<string, Array<{ id: string; amount: number; currency: string; drawer: boolean; settled: number }>>();
    const stock = { now: 5000 };
    const goods = new Map<string, number>();
    const move = (currency: string, amount: number) => { if (currency === "NIO") cash += amount; else dollars += amount; };
    for (let n = 0; n < 240; n++) {
      const currency = random(3) ? "NIO" : "USD";
      const what = random(8);
      const open = [...debts].filter(([, left]) => left > 0);
      if (what < 2) {
        const quantity = 1000 * (1 + random(30));
        const total = 1 + random(50_000);
        const now = random(3) ? 1 + random(total) : 0;
        const isDrawer = random(2) === 0;
        const { id } = await buy([line(total, quantity), line(0, 1000), line(random(500), 1000, free)], {
          currency, at: ago(random(30)), payment: now ? { source: isDrawer ? "drawer" : "other", currency, amount: now } : null });
        const bill = (await store.bills.get(id))!;
        expect(bill.owed).toBe(bill.total - now);
        debts.set(id, bill.owed);
        paid.set(id, bill.payments.map((one) => ({ id: one.id, amount: now, currency, drawer: isDrawer, settled: now })));
        if (now && isDrawer) move(currency, -now);
        goods.set(id, quantity + 1000);
        stock.now += quantity + 1000;
      } else if (what === 2) {
        const total = 1 + random(9000);
        const id = await spend(total, { currency, payment: drawer(total, currency), category: random(2) ? "power" : "rent" });
        move(currency, -total);
        debts.set(id, 0);
        paid.set(id, [{ id: (await store.bills.get(id))!.payments[0]!.id, amount: total, currency, drawer: true, settled: total }]);
      } else if (what === 3 && open.length) {
        const [id, left] = open[random(open.length)]!;
        const bill = (await store.bills.get(id))!;
        const full = amountToFinish(left, bill.currency, currency, business)!;
        const amount = random(2) ? full : Math.max(Math.min(full, 40), random(full) + 1);
        const pay = uuid();
        await store.bills.addPayment(pay, id, drawer(amount, currency));
        const after = (await store.bills.get(id))!;
        move(currency, -amount);
        if (amount === full) expect(after.owed).toBe(0);
        debts.set(id, after.owed);
        paid.get(id)!.push({ id: pay, amount, currency, drawer: true, settled: left - after.owed });
      } else if (what === 4 && debts.size) {
        const id = [...debts.keys()][random(debts.size)]!;
        const list = paid.get(id)!;
        if (random(2) && list.length) {
          const [one] = list.splice(random(list.length), 1);
          await store.bills.undoPayment(one!.id, true);
          if (one!.drawer) move(one!.currency, one!.amount);
          debts.set(id, debts.get(id)! + one!.settled);
        } else {
          await store.bills.cancel(id, true);
          for (const one of list) if (one.drawer) move(one.currency, one.amount);
          stock.now -= goods.get(id) ?? 0;
          for (const map of [debts, paid, goods]) map.delete(id);
        }
      } else if (what === 5) {
        const quantity = 1000 * (1 + random(5));
        await store.stock.move(uuid(), { productId: cola.id, kind: random(2) ? "house" : "waste", reason: null, note: "", quantity }).catch(() =>
          store.stock.move(uuid(), { productId: cola.id, kind: "house", reason: null, note: "", quantity })).catch(() => undefined);
        stock.now = (await fresh()).stock!;
      } else {
        const quantity = 1000 * (1 + random(6));
        cash += (await sell(quantity)).total;
        stock.now -= quantity;
      }
    }
    expect([await inDrawer(), await inDrawer("USD"), (await fresh()).stock]).toEqual([cash, dollars, stock.now]);
    const owed = await store.bills.owed("2026-12-26");
    expect(owed.totals.reduce((sum, one) => sum + one.amount, 0)).toBe([...debts.values()].reduce((sum, left) => sum + left, 0));
    await checkAll();
    const report = await store.cash.close(shift, [{ currency: "NIO", pieces: [], other: Math.max(0, cash) }, { currency: "USD", pieces: [], other: Math.max(0, dollars) }], "");
    expect(report.currencies.map((row) => row.expected)).toEqual([cash, dollars]);
  });

  it("survives the power going out while buying, paying and cancelling", async () => {
    const script = fileURLToPath(new URL("./bill-writer.ts", import.meta.url));
    for (let n = 0; n < 3; n++) {
      driver.close();
      const child = spawn(process.execPath, [script, path], { stdio: ["ignore", "pipe", "inherit"] });
      const saved: string[] = [];
      await new Promise<void>((resolve) => {
        child.stdout.on("data", (chunk: Buffer) => { saved.push(...chunk.toString().split("\n").filter(Boolean)); if (saved.length > 6 + n * 4) child.kill("SIGKILL"); });
        child.on("close", () => resolve());
      });
      driver = new NodeSqliteDriver(path);
      store = await Store.open(driver);
      const found = (await driver.all<{ id: string }>(`SELECT id FROM bills UNION ALL SELECT id FROM bill_payments`)).map((row) => row.id);
      expect(saved.length).toBeGreaterThan(5);
      for (const id of saved.filter((one) => one.length === 36)) expect(found).toContain(id);
      await checkAll();
    }
  });
});

describe("upgrade", () => {
  it("turns the money already taken out for the shop into expenses", async () => {
    const old = new NodeSqliteDriver(join(folder, "old.db"));
    await migrate(old, MIGRATIONS.slice(0, 6));
    const at = "2026-01-02T03:04:05.678Z";
    const add = (sql: string, ...params: Array<string | number>) => ({ sql, params });
    const movement = (id: string, kind: string, reason: string, currency: string, amount: number) => add(`INSERT INTO cash_movements VALUES (?, 't', ?, ?, 'Bolsas', NULL, ?, ?, ?, ?, 'd')`, id, kind, reason, currency, amount, at, at);
    await old.batch([
      add(`INSERT INTO local_meta VALUES ('device_id', 'd')`),
      add(`INSERT INTO business (id, name, phone, address, base_currency, second_currency, exchange_rate, number_format, prices_include_tax, created_at, updated_at, device_id) VALUES ('b', 'Vieja', '', '', 'NIO', 'USD', 36600000, 'comma-dot', 1, ?, ?, 'd')`, at, at),
      add(`INSERT INTO shifts VALUES ('t', 1, ?, ?, 'd')`, at, at),
      movement("m0", "opening", "opening", "NIO", 9000), movement("m1", "out", "expense", "NIO", 1500), movement("m2", "out", "expense", "USD", 101), movement("m3", "out", "owner", "NIO", 700), movement("m4", "out", "supplier", "NIO", 100),
    ]);
    const upgraded = await Store.open(old);
    const bills = await upgraded.bills.list({ limit: 9 });
    expect(bills.map(({ id, category, note, total, baseTotal, owed }) => [id, category, note, total, baseTotal, owed]).sort()).toEqual([["m1", "other", "Bolsas", 1500, 1500, 0], ["m2", "other", "Bolsas", 101, 3697, 0]]);
    expect((await upgraded.reports.sales(always)).expenses).toEqual([{ category: "other", amount: 5197 }]);
    await checkDrawer(old);
    await checkBills(old, upgraded);
    await upgraded.bills.cancel("m1", true);
    expect((await old.all<{ sum: number }>(`SELECT SUM(amount) AS sum FROM drawer WHERE currency = 'NIO'`))[0]!.sum).toBe(8200);
    old.close();
  });
});
