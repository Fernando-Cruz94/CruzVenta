import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inCash, type Customer, type Method, type OrderInput, type Product, type ProductInput, type PromotionInput, type Tender } from "@cruzventa/core";
import { itemsLeft, migrate, MIGRATIONS, refundAmounts, Store, type RefundItem, type SaleDetail } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business, checkBills, checkDrawer, checkOrders, checkRefunds, checkReports } from "./helpers.ts";

const uuid = () => crypto.randomUUID();
const reason = (value: string, detail?: string) => (detail ? { reason: value, detail } : { reason: value });
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;
let coffee: Product;
let bread: Product;
let ana: Customer;

const input = (extra: Partial<ProductInput>): ProductInput => ({ name: "Café", code: null, categoryId: null, taxId: null, cost: 500, price: 1500, tracked: true, startStock: 10_000, ...extra });
const cash = (amount: number, currency = "NIO"): Tender => ({ method: "cash", currency, amount, reference: "" });
const other = (method: Method, amount: number, currency = "NIO"): Tender => ({ method, currency, amount, reference: "" });
const pays = (received: number) => inCash({ currency: "NIO", received, changeCurrency: "NIO" });
const terms = (extra: Partial<OrderInput> = {}): OrderInput => ({ kind: "layaway", customerId: ana.id, day: null, place: "", note: "", ...extra });
const fresh = async (product: Product) => (await store.getProduct(product.id))!;
const stockOf = async (product: Product) => [(await fresh(product)).stock, (await fresh(product)).reserved];
const inDrawer = async (currency = "NIO") => (await driver.all<{ sum: number }>(`SELECT COALESCE(SUM(amount), 0) AS sum FROM drawer WHERE currency = ?`, [currency]))[0]!.sum;
const openShift = (amount = 0) => store.cash.open(uuid(), ["NIO", "USD"].map((currency) => ({ currency, amount })));
async function closeShift() {
  const shift = (await store.cash.current())!;
  const money = await driver.all<{ currency: string; amount: number }>(`SELECT currency, SUM(amount) AS amount FROM drawer WHERE shift_id = ? GROUP BY currency`, [shift.id]);
  const counts = ["NIO", "USD"].map((currency) => ({ currency, pieces: [], other: money.find((one) => one.currency === currency)?.amount ?? 0 }));
  return store.cash.close(shift.id, counts as never, "");
}
async function open(lines: Array<[Product, number]>, id: string = uuid()): Promise<string> {
  await store.sales.saveOpen({ id, slot: 1, lines: lines.map(([product, quantity]) => ({ id: uuid(), productId: product.id, name: "", price: 0, taxId: null, quantity })) });
  return id;
}
async function keep(lines: Array<[Product, number]>, total: number, extra: Partial<OrderInput> = {}) {
  return store.orders.create(await open(lines), terms(extra), total);
}
async function giveBack(sale: SaleDetail, items: RefundItem[] = itemsLeft(sale), kind: "return" | "cancel" = "return") {
  return store.refunds.save(uuid(), sale.id, { kind, reason: "mistake", note: "", currency: "NIO", items }, refundAmounts(sale, items, (await store.getBusiness())!, "NIO")!.amount);
}
const promotion = (extra: Partial<PromotionInput>): PromotionInput => ({
  name: "Oferta", kind: "off", valueKind: "percent", value: 10_000, buy: 1, get: 1, scope: "all", categoryId: null, items: [], reward: null, minTotal: 0, fromDay: null, toDay: null, days: [], active: true, ...extra,
});

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-orders-"));
  path = join(folder, "data.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  await store.saveBusiness(business);
  await openShift();
  coffee = await store.saveProduct(input({}));
  bread = await store.saveProduct(input({ name: "Pan", cost: 200, price: 700 }));
  ana = await store.customers.save({ name: "Ana Pérez", phone: "8888-1234", notes: "" }, uuid());
});
afterEach(async () => {
  await checkDrawer(driver);
  await checkRefunds(driver);
  await checkBills(driver, store);
  await checkReports(driver, store);
  await checkOrders(driver);
  await driver.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("quotes", () => {
  it("only say the prices, and are charged at those prices", async () => {
    const quote = await keep([[coffee, 2000]], 3000, { kind: "quote", customerId: null, day: "2026-12-31", note: " Para  mañana " });
    expect(quote).toMatchObject({ number: 1, kind: "quote", state: "open", customer: null, total: 3000, left: 3000, note: "Para mañana", day: "2026-12-31" });
    expect([await stockOf(coffee), await inDrawer(), await store.sales.listOpen()]).toEqual([[10_000, 0], 0, []]);
    await store.saveProduct(input({ price: 9900, cost: 800 }), coffee.id);
    await expect(store.orders.receive(uuid(), quote.id, cash(100))).rejects.toMatchObject(reason("invalid"));
    await expect(store.orders.deliver(quote.id, pays(2999), 3000)).rejects.toMatchObject(reason("invalid"));
    await expect(store.orders.deliver(quote.id, null, 3000)).rejects.toMatchObject(reason("invalid"));
    await expect(store.orders.deliver(quote.id, pays(5000), 2000)).rejects.toMatchObject(reason("order_changed"));
    const sale = await store.orders.deliver(quote.id, pays(5000), 3000);
    expect(sale).toMatchObject({ id: quote.id, number: 1, total: 3000, lines: [{ price: 1500, quantity: 2000 }] });
    expect([await stockOf(coffee), await inDrawer()]).toEqual([[8000, 0], 3000]);
    // The cost is the one it had when it left.
    expect(await driver.all(`SELECT cost FROM sale_lines`)).toEqual([{ cost: 800 }]);
    expect(await store.orders.get(quote.id)).toMatchObject({ state: "done", saleNumber: 1 });
    expect((await store.orders.deliver(quote.id, pays(5000), 3000)).number).toBe(1);
    expect(await store.sales.count()).toBe(1);
  });

  it("become an order or a layaway, but not the other way around", async () => {
    const quote = await keep([[coffee, 2000]], 3000, { kind: "quote", customerId: null });
    await expect(store.orders.change(quote.id, terms({ customerId: null }))).rejects.toMatchObject(reason("invalid"));
    expect(await store.orders.change(quote.id, terms({ kind: "order", place: "Casa azul" }))).toMatchObject({ kind: "order", place: "Casa azul", customer: { name: "Ana Pérez" } });
    expect(await stockOf(coffee)).toEqual([10_000, 2000]);
    expect((await store.orders.setReady(quote.id, true)).ready).toBe(true);
    await expect(store.orders.change(quote.id, terms({ kind: "quote" }))).rejects.toMatchObject(reason("invalid"));
    expect(await store.orders.change(quote.id, terms())).toMatchObject({ kind: "layaway", ready: false, place: "" });
    expect(await stockOf(coffee)).toEqual([10_000, 2000]);
  });
});

describe("layaways", () => {
  it("are paid in parts, in several shifts, and leave when they are paid", async () => {
    const order = await keep([[coffee, 2000], [bread, 1000]], 3700);
    expect(await stockOf(coffee)).toEqual([10_000, 2000]);
    const pay = uuid();
    await store.orders.receive(pay, order.id, cash(1000));
    await store.orders.receive(pay, order.id, cash(1000));
    expect([await inDrawer(), (await store.orders.get(order.id))!.left]).toEqual([1000, 2700]);
    // Nothing is sold yet.
    expect([await store.sales.count(), (await store.reports.today("2000-01-01", "2100-01-01", "NIO")).count]).toEqual([0, 0]);
    const first = await closeShift();
    expect(first.currencies.find((row) => row.currency === "NIO")).toMatchObject({ sales: 0, advances: 1000, expected: 1000 });
    await expect(store.orders.receive(uuid(), order.id, cash(1))).rejects.toMatchObject(reason("no_shift"));
    await openShift();
    await store.orders.receive(uuid(), order.id, other("card", 700));
    await expect(store.orders.receive(uuid(), order.id, cash(2001))).rejects.toMatchObject(reason("invalid"));
    await expect(store.orders.deliver(order.id, null, 2000)).rejects.toMatchObject(reason("invalid"));
    const sale = await store.orders.deliver(order.id, pays(5000), 2000);
    expect(sale.payments.map((one) => [one.kind, one.method, one.amount, one.advance])).toEqual([["received", "cash", 1000, true], ["received", "card", 700, true], ["received", "cash", 5000, false], ["change", "cash", 3000, false]]);
    expect([await stockOf(coffee), await stockOf(bread)]).toEqual([[8000, 0], [9000, 0]]);
    const second = await closeShift();
    expect(second.currencies.find((row) => row.currency === "NIO")).toMatchObject({ sales: 2000, advances: 0, expected: 2000 });
    expect(second.others).toMatchObject([{ method: "card", sales: 0, advances: 700, count: 0 }]);
    const report = await store.reports.sales({ marks: ["2000-01-01", "2100-01-01"], currency: "NIO" });
    expect(Object.fromEntries(report.methods.map((one) => [one.method, one.amount]))).toMatchObject({ cash: 3000, card: 700 });
    // Afterwards it is a sale like any other.
    await openShift();
    await giveBack(sale, undefined, "cancel");
    expect(await stockOf(coffee)).toEqual([10_000, 0]);
  });

  it("can be paid completely before, and in both currencies", async () => {
    const order = await keep([[coffee, 10_000]], 15_000);
    await store.orders.receive(uuid(), order.id, cash(200, "USD"));
    const left = (await store.orders.get(order.id))!.left;
    expect(left).toBe(15_000 - 7320);
    // Another day, with another exchange rate, what was received is still worth the same.
    await store.saveBusiness({ ...business, exchangeRate: 40_000_000 });
    expect((await store.orders.get(order.id))!.left).toBe(left);
    await store.orders.receive(uuid(), order.id, other("transfer", left));
    await expect(store.orders.receive(uuid(), order.id, cash(1))).rejects.toMatchObject(reason("invalid"));
    await expect(store.orders.deliver(order.id, pays(100), 0)).rejects.toMatchObject(reason("invalid"));
    const sale = await store.orders.deliver(order.id, null, 0);
    expect(sale).toMatchObject({ total: 15_000, rounding: 0 });
    expect(sale.payments[0]).toMatchObject({ currency: "USD", exchangeRate: 36_600_000, baseAmount: 7320 });
    expect([await inDrawer("USD"), await inDrawer()]).toEqual([200, 0]);
  });

  it("round in cash like any sale", async () => {
    await store.saveBusiness({ ...business, cashRounding: 500 });
    const order = await keep([[coffee, 1000], [bread, 1000]], 2200);
    await store.orders.receive(uuid(), order.id, cash(1000));
    await store.orders.receive(uuid(), order.id, cash(1000));
    expect((await store.orders.get(order.id))!.left).toBe(0);
    expect(await store.orders.deliver(order.id, null, 0)).toMatchObject({ total: 2200, rounding: -200 });
    const second = await keep([[coffee, 1000], [bread, 1000]], 2200);
    await store.orders.receive(uuid(), second.id, other("card", 900));
    expect(await store.orders.deliver(second.id, pays(1500), 1300)).toMatchObject({ total: 2200, rounding: 200 });
  });

  it("give everything back when they are cancelled", async () => {
    const order = await keep([[coffee, 2000]], 3000);
    await store.orders.receive(uuid(), order.id, cash(1000));
    await store.orders.receive(uuid(), order.id, other("card", 500));
    const wrong = uuid();
    await store.orders.receive(wrong, order.id, cash(10, "USD"));
    await store.orders.giveBack(wrong, order.id);
    await store.orders.giveBack(wrong, order.id);
    expect(await store.orders.get(order.id)).toMatchObject({ paid: 1500, left: 1500 });
    expect(await inDrawer("USD")).toBe(0);
    expect(await store.orders.cancel(order.id, "No  volvió")).toMatchObject({ state: "cancelled", paid: 0, closeNote: "No volvió" });
    expect((await store.orders.cancel(order.id, "")).closeNote).toBe("No volvió");
    expect([await inDrawer(), await stockOf(coffee)]).toEqual([0, [10_000, 0]]);
    const report = await closeShift();
    expect(report.currencies.find((row) => row.currency === "NIO")).toMatchObject({ advances: 1000, advancesBack: 1000, expected: 0 });
    expect(report.others).toMatchObject([{ method: "card", advances: 500, advancesBack: 500 }]);
    await openShift();
    for (const late of [store.orders.receive(uuid(), order.id, cash(1)), store.orders.deliver(order.id, pays(3000), 3000), store.orders.change(order.id, terms()), store.orders.setReady(order.id, true)]) {
      await expect(late).rejects.toMatchObject(reason("order_changed"));
    }
    // Its lines can be sold again with the prices of today.
    await store.deleteProduct(bread.id);
    expect(await store.orders.linesAgain(order.id)).toMatchObject({ missing: 0, lines: [{ productId: coffee.id, quantity: 2000 }] });
  });

  it("keep aside what a combo is made of, and count it out of what can be sold", async () => {
    const combo = await store.saveProduct(input({ name: "Desayuno", cost: 0, price: 2000, tracked: false }));
    await store.combos.save(combo.id, [{ productId: coffee.id, quantity: 1000 }, { productId: bread.id, quantity: 2000 }]);
    const order = await keep([[combo, 3000], [bread, 1000]], 6700);
    expect([await stockOf(coffee), await stockOf(bread)]).toEqual([[10_000, 3000], [10_000, 7000]]);
    expect((await fresh(combo)).comboLeft).toBe(1000);
    expect(await store.stock.available([bread.id])).toEqual(new Map([[bread.id, 3000]]));
    await store.saveProduct(input({ name: "Pan", cost: 200, price: 700, minStock: 3000, tracked: undefined as never, startStock: undefined as never }), bread.id);
    expect((await store.listProducts({ low: true, limit: 5 })).map((one) => one.name)).toEqual(["Pan"]);
    await store.orders.deliver(order.id, pays(6700), 6700);
    expect([await stockOf(coffee), await stockOf(bread)]).toEqual([[7000, 0], [3000, 0]]);
  });
});

describe("orders", () => {
  it("keep promotions, discounts and presentations as they were", async () => {
    await store.prices.savePromotion(promotion({}), uuid());
    const id = await open([[coffee, 2000], [bread, 1000]]);
    await store.sales.setDiscount(id, { kind: "amount", value: 333 }, 3330);
    await expect(store.orders.create(id, terms({ kind: "order" }), 3330)).rejects.toMatchObject(reason("sale_changed"));
    const order = await store.orders.create(id, terms({ kind: "order" }), 2997);
    expect(order).toMatchObject({ total: 2997, promoted: 370, discount: 703, lines: [{ promotion: { name: "Oferta", amount: 300 } }, { promotion: { amount: 70 } }] });
    const [one] = await store.prices.promotions();
    await store.prices.removePromotion(one!.id);
    const sale = await store.orders.deliver(id, pays(3000), 2997);
    expect(sale).toMatchObject({ total: 2997, promoted: 370, discount: 703 });
    expect(sale.promotions).toHaveLength(2);
    const half = await giveBack(sale, [{ lineId: sale.lines[0]!.id, quantity: 1000, damaged: false }]);
    await giveBack(half);
  });

  it("are found by name, phone and number, and warn on their day", async () => {
    const first = await keep([[coffee, 1000]], 1500, { kind: "order", day: "2026-12-26" });
    await keep([[coffee, 1000]], 1500, { kind: "order", day: "2026-12-28" });
    await keep([[coffee, 1000]], 1500, { day: "2026-12-25" });
    await keep([[coffee, 1000]], 1500, { kind: "quote", customerId: null, day: "2026-12-01" });
    expect(await store.orders.due("2026-12-26")).toEqual({ orders: 1, layaways: 1 });
    expect(await store.orders.due("2026-12-25")).toEqual({ orders: 0, layaways: 0 });
    expect((await store.orders.list({ limit: 9 })).map((one) => one.number)).toEqual([4, 3, 1, 2]);
    for (const [text, count] of [["perez ana", 3], ["88881234", 3], ["8888-12", 3], ["2", 1], ["nadie", 0]] as const) expect(await store.orders.count({ text })).toBe(count);
    expect(await store.orders.count({ kind: "order" })).toBe(2);
    await store.orders.cancel(first.id, "");
    expect([await store.orders.count({ closed: true }), await store.orders.count({ customerId: ana.id })]).toEqual([1, 2]);
  });

  it("stop what would leave them without sense", async () => {
    const order = await keep([[coffee, 1000]], 1500);
    await expect(store.customers.remove(ana.id)).rejects.toMatchObject(reason("orders_open"));
    await expect(store.saveBusiness({ ...business, baseCurrency: "HNL", secondCurrency: null, exchangeRate: null }, { keepPriceNumbers: true })).rejects.toMatchObject(reason("orders_open"));
    await expect(open([[coffee, 1000]], order.id)).rejects.toThrow("already an order");
    await expect(driver.batch([{ sql: `UPDATE orders SET total = 1 WHERE id = ?`, params: [order.id] }])).rejects.toThrow("cannot change");
    await expect(driver.batch([{ sql: `UPDATE orders SET state = 'done', closed_at = 'x' WHERE id = ?`, params: [order.id] }])).rejects.toThrow("no sale");
    await store.orders.receive(uuid(), order.id, cash(1500));
    await expect(driver.batch([{ sql: `UPDATE orders SET state = 'cancelled', closed_at = 'x' WHERE id = ?`, params: [order.id] }])).rejects.toThrow("still has money");
    await expect(driver.batch([{ sql: `UPDATE order_payments SET amount = 1` }])).rejects.toThrow("cannot change");
    await expect(driver.batch([{ sql: `DELETE FROM order_lines` }])).rejects.toThrow("cannot change");
  });

  it("ask for an owner to give money back, but not to receive it", async () => {
    const order = await keep([[coffee, 1000]], 1500);
    const empty = await keep([[coffee, 1000]], 1500);
    await store.access.enable("Rosa", "4826");
    const luis = await store.access.saveUser({ name: "Luis", role: "cashier", permissions: [], pin: "7315" });
    store.access.leave();
    await store.access.enter(luis.id, "7315");
    await store.orders.receive(uuid(), order.id, cash(500));
    await expect(store.orders.cancel(order.id, "")).rejects.toMatchObject(reason("not_allowed", "refund"));
    await expect(store.orders.giveBack(uuid(), order.id)).rejects.toMatchObject(reason("not_allowed", "refund"));
    await store.orders.cancel(empty.id, "");
    await expect(store.points.adjust(uuid(), ana.id, 50, "")).rejects.toMatchObject(reason("not_allowed", "promotions"));
    await expect(store.points.setRule({ per: 1000, value: 10 })).rejects.toMatchObject(reason("not_allowed", "promotions"));
    expect((await store.orders.deliver(order.id, pays(1000), 1000)).by).toBe("Luis");
    store.access.leave();
    await expect(store.orders.cancel(order.id, "")).rejects.toMatchObject({ reason: "not_allowed" });
    const [rosa] = await store.access.users();
    await store.access.enter(rosa!.id, "4826");
  });
});

describe("points", () => {
  const rule = { per: 1000, value: 100 };
  const balance = () => store.points.balance(ana.id);
  async function sell(quantity: number, points = 0, received = 1_000_000) {
    const id = await open([[coffee, quantity]]);
    await store.sales.setInfo({ id, slot: 1, customer: { id: ana.id, name: "" }, note: "" });
    if (points) await store.sales.setPoints(id, points);
    return store.sales.complete(id, pays(received), quantity * 1.5 - points * rule.value);
  }

  it("are earned and used, and go back with what they came from", async () => {
    await sell(2000);
    expect(await balance()).toBe(0);
    expect((await store.points.setRule(rule)).points).toEqual(rule);
    const first = await sell(4000);
    expect([first.earned, await balance()]).toEqual([6, 6]);
    const second = await sell(2000, 5);
    expect(second).toMatchObject({ total: 2500, points: 5, pointsOff: 500, discount: 500, earned: 2 });
    expect(await balance()).toBe(3);
    await giveBack(first, [{ lineId: first.lines[0]!.id, quantity: 1000, damaged: false }]);
    expect(await balance()).toBe(1);
    const half = await giveBack(second, [{ lineId: second.lines[0]!.id, quantity: 1000, damaged: false }]);
    expect(await balance()).toBe(0);
    await giveBack(half);
    expect(await balance()).toBe(4);
    expect((await store.points.history(ana.id, 20)).map((one) => [one.kind, one.points])).toEqual([["back", 5], ["lost", -1], ["lost", -1], ["lost", -2], ["earned", 2], ["used", -5], ["earned", 6]]);
  });

  it("cannot be used twice, nor by somebody else", async () => {
    await store.points.setRule(rule);
    const change = uuid();
    await store.points.adjust(change, ana.id, 10, "Tarjeta de cartón");
    await store.points.adjust(change, ana.id, 10, "");
    expect(await balance()).toBe(10);
    const luis = await store.customers.save({ name: "Luis", phone: "", notes: "" }, uuid());
    const one = await open([[coffee, 1000]]);
    await expect(store.sales.setPoints(one, 1)).rejects.toMatchObject(reason("invalid"));
    await store.sales.setInfo({ id: one, slot: 1, customer: { id: ana.id, name: "" }, note: "" });
    await expect(store.sales.setPoints(one, 11)).rejects.toMatchObject(reason("points_changed"));
    await store.sales.setPoints(one, 10);
    await sell(1000, 8);
    await expect(store.sales.complete(one, pays(1000), 500)).rejects.toMatchObject(reason("points_changed"));
    await store.sales.setInfo({ id: one, slot: 1, customer: { id: luis.id, name: "" }, note: "" });
    expect((await store.sales.listOpen())[0]!.points).toBe(0);
    expect((await store.sales.complete(one, pays(1500), 1500)).points).toBe(0);
  });

  it("wait until an order is delivered, and stop when they are turned off", async () => {
    await store.points.setRule(rule);
    await store.points.adjust(uuid(), ana.id, 5, "");
    const id = await open([[coffee, 2000]]);
    await store.sales.setInfo({ id, slot: 1, customer: { id: ana.id, name: "" }, note: "" });
    await store.sales.setPoints(id, 5);
    await store.orders.create(id, terms(), 3000);
    expect(await balance()).toBe(5);
    await store.orders.deliver(id, pays(3000), 3000);
    expect(await balance()).toBe(8);
    await store.points.setRule(null);
    const last = await open([[coffee, 2000]]);
    await store.sales.setInfo({ id: last, slot: 1, customer: { id: ana.id, name: "" }, note: "" });
    await store.sales.setPoints(last, 5);
    expect(await store.sales.complete(last, pays(3000), 3000)).toMatchObject({ points: 0, earned: 0 });
    expect(await balance()).toBe(8);
    for (const bad of [{ per: 100, value: 100 }, { per: 0, value: 0 }]) await expect(store.points.setRule(bad)).rejects.toMatchObject(reason("invalid"));
    await expect(driver.batch([{ sql: `UPDATE point_movements SET points = 99` }])).rejects.toThrow("cannot change");
  });
});

it("balances after many random things", async () => {
  await store.points.setRule({ per: 700, value: 30 });
  await store.saveBusiness({ ...business, cashRounding: 50 });
  let seed = 7;
  const random = (max: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % max; };
  await closeShift();
  await openShift(5_000_000);
  const pick = <T>(all: readonly T[]) => all[random(all.length)]!;
  const live: string[] = [];
  const sold: string[] = [];
  for (let n = 0; n < 160; n++) {
    const what = random(8);
    if (what < 3 || !live.length) {
      const lines: Array<[Product, number]> = [[coffee, 1000 * (1 + random(3))], ...(random(2) ? [[bread, 1000 * (1 + random(4))] as [Product, number]] : [])];
      const total = lines.reduce((sum, [product, quantity]) => sum + (product.price * quantity) / 1000, 0);
      live.push((await keep(lines, total, { kind: pick(["quote", "order", "layaway"]) })).id);
      continue;
    }
    const id = pick(live);
    const order = (await store.orders.get(id))!;
    if (what < 6 && order.kind !== "quote" && order.left) {
      const usd = random(3) === 0;
      await store.orders.receive(uuid(), id, { method: pick(["cash", "card", "transfer"]), currency: usd ? "USD" : "NIO", amount: 1 + random(Math.max(1, Math.floor(order.left / (usd ? 40 : 1)))), reference: "" });
    } else if (what === 6) {
      await store.orders.cancel(id, "");
      live.splice(live.indexOf(id), 1);
    } else {
      await store.orders.deliver(id, order.left ? pays(order.left + random(5000) + 50) : null, order.left);
      live.splice(live.indexOf(id), 1);
      sold.push(id);
    }
    if (random(6) === 0 && sold.length) await giveBack((await store.sales.get(sold.pop()!))!);
    if (random(25) === 0) { await closeShift(); await openShift(5_000_000); }
  }
  expect(sold.length).toBeGreaterThan(5);
  await closeShift();
}, 60_000);

it("keeps the money and the stock right when the power goes out", async () => {
  await driver.close();
  const child = spawn(process.execPath, [fileURLToPath(new URL("order-writer.ts", import.meta.url)), path], { stdio: ["ignore", "pipe", "pipe"] });
  let done = 0;
  await new Promise<void>((resolve, reject) => {
    let errors = "";
    child.stderr.on("data", (chunk: Buffer) => { errors += chunk; });
    child.stdout.on("data", (chunk: Buffer) => { done += String(chunk).split("\n").length - 1; if (done >= 25) child.kill("SIGKILL"); });
    child.on("exit", () => (done >= 25 ? resolve() : reject(new Error(errors))));
  });
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  expect(await store.orders.count({}) + await store.orders.count({ closed: true })).toBeGreaterThanOrEqual(25);
  const { stock, reserved } = await fresh(coffee);
  const [counted] = await driver.all<{ sold: number; kept: number }>(`SELECT COALESCE(SUM(state = 'done'), 0) * 2000 AS sold, COALESCE(SUM(state = 'open'), 0) * 2000 AS kept FROM orders`);
  expect([stock, reserved]).toEqual([10_000 - counted!.sold, counted!.kept]);
}, 60_000);

it("brings a database of the version before without losing anything", async () => {
  const old = new NodeSqliteDriver(join(folder, "old.db"));
  await migrate(old, MIGRATIONS.slice(0, 11));
  const now = "2026-12-01T10:00:00.000Z";
  await old.batch([
    { sql: `INSERT INTO shifts (id, number, created_at, updated_at, device_id) VALUES ('t', 1, ?, ?, 'd')`, params: [now, now] },
    { sql: `INSERT INTO cash_movements (id, shift_id, kind, reason, note, currency, amount, created_at, updated_at, device_id) VALUES ('m', 't', 'opening', 'opening', '', 'NIO', 5000, ?, ?, 'd')`, params: [now, now] },
  ]);
  await migrate(old, MIGRATIONS);
  expect(await old.all(`SELECT kind, amount FROM drawer`)).toEqual([{ kind: "opening", amount: 5000 }]);
  expect(await old.all(`SELECT * FROM orders`)).toEqual([]);
  await old.close();
});
