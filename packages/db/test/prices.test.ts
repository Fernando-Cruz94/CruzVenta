import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inCash, NO_SPECIALS, priceSale, type Product, type ProductInput, type PromotionInput } from "@cruzventa/core";
import { itemsLeft, migrate, MIGRATIONS, refundAmounts, Store, type RefundItem, type SaleDetail } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business, checkBills, checkDrawer, checkRefunds, checkReports } from "./helpers.ts";

const uuid = () => crypto.randomUUID();
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;
let soda: Product;
let bread: Product;
let box: string;

const input = (extra: Partial<ProductInput>): ProductInput => ({ name: "Gaseosa", code: null, categoryId: null, taxId: null, cost: 1000, price: 2000, tracked: true, startStock: 100_000, ...extra });
const promo = (extra: Partial<PromotionInput>): PromotionInput => ({
  name: "Promo", kind: "off", valueKind: "percent", value: 10_000, buy: 0, get: 0, scope: "all", categoryId: null, items: [], reward: null, minTotal: 0, fromDay: null, toDay: null, days: [], active: true, ...extra,
});
const twoForOne = promo({ name: "2x1", kind: "bundle", buy: 2, get: 1 });
type Line = { product: Product; quantity: number; presentationId?: string };
async function openSale(lines: Line[], id = uuid()) {
  await store.sales.saveOpen({ id, slot: 1, lines: lines.map(({ product, ...line }) => ({ id: uuid(), productId: product.id, name: "", price: 0, taxId: null, ...line })) });
  return id;
}
/** What the screen shows. */
async function onScreen(id: string) {
  const sale = (await store.sales.listOpen()).find((one) => one.id === id)!;
  return priceSale(sale.lines, (await store.getBusiness())!.pricesIncludeTax, await store.prices.book(), sale.priceListId, new Date());
}
const pay = (id: string, total: number, currency = "NIO") => store.sales.complete(id, inCash({ currency, received: 1_000_000, changeCurrency: "NIO" }), total);
async function sell(lines: Line[]) {
  const id = await openSale(lines);
  return pay(id, (await onScreen(id)).total);
}
async function giveBack(sale: SaleDetail, items: RefundItem[] | "all") {
  const fresh = (await store.sales.get(sale.id))!;
  const list = items === "all" ? itemsLeft(fresh) : items;
  return store.refunds.save(uuid(), sale.id, { kind: items === "all" ? "cancel" : "return", reason: "mistake", note: "", currency: "NIO", items: list }, refundAmounts(fresh, list, (await store.getBusiness())!, "NIO")!.amount);
}
async function checkAll() {
  await checkDrawer(driver);
  await checkRefunds(driver);
  await checkBills(driver, store);
  await checkReports(driver, store);
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  path = join(folder, "test.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  await store.saveBusiness(business);
  await store.cash.open(uuid(), [{ currency: "NIO", amount: 0 }, { currency: "USD", amount: 0 }]);
  const tax = await store.saveTax({ name: "IVA", rate: 15_000 });
  box = uuid();
  soda = await store.saveProduct(input({ taxId: tax, presentations: [{ id: box, name: "Caja", units: 12_000, price: 20_000, code: null }] }));
  bread = await store.saveProduct(input({ name: "Pan", price: 500, cost: 300 }));
});
afterEach(() => {
  vi.useRealTimers();
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

describe("promotions in a sale", () => {
  it("charges what the screen shows and remembers why", async () => {
    await store.prices.savePromotion(twoForOne, "p");
    await store.prices.savePromotion(promo({ name: "Total", kind: "total", minTotal: 4000, value: 10_000 }), "t");
    const sale = await sell([{ product: soda, quantity: 5000 }, { product: bread, quantity: 1000 }]);
    // Three sodas and the bread, which is the free one of its pair, less 10%
    expect(sale).toMatchObject({ total: 5400, discount: 5100, promoted: 5100, priceList: null });
    expect(sale.promotions.map(({ name, amount }) => [name, amount])).toEqual([["2x1", 4000], ["2x1", 500], ["Total", 600]]);
    expect((await store.getProduct(soda.id))!.stock).toBe(95_000);
    await checkAll();
  });
  it("goes back in proportion, and whole when it is cancelled", async () => {
    await store.prices.savePromotion(promo({ kind: "bundle", buy: 3, get: 2, name: "3x2" }), "p");
    const sale = await sell([{ product: soda, quantity: 3000 }]);
    expect(sale.total).toBe(4000);
    const part = await giveBack(sale, [{ lineId: sale.lines[0]!.id, quantity: 1000, damaged: false }]);
    expect(part.refunded).toBe(1333);
    expect((await giveBack(sale, "all")).refunded).toBe(4000);
    expect((await store.getProduct(soda.id))!.stock).toBe(100_000);
    await checkAll();
    expect(await store.prices.promotions()).toMatchObject([{ sales: 0, amount: 0 }]);
  });
  it("lets a discount by hand go on top", async () => {
    await store.prices.savePromotion(promo({}), "p");
    const id = await openSale([{ product: soda, quantity: 1000 }]);
    await store.sales.setDiscount(id, { kind: "amount", value: 300 }, 1800);
    expect(await pay(id, 1500, "USD")).toMatchObject({ total: 1500, discount: 500, promoted: 200 });
    await checkAll();
  });
  it("can leave a sale at zero", async () => {
    await store.prices.savePromotion(promo({ value: 100_000 }), "p");
    const sale = await sell([{ product: bread, quantity: 2000 }]);
    expect(sale).toMatchObject({ total: 0, tax: 0, promoted: 1000 });
    await giveBack(sale, "all");
    await checkAll();
  });
  it("saves nothing when it changed or ended meanwhile", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 26, 23, 59) });
    await store.prices.savePromotion(promo({ toDay: "2026-12-26" }), "p");
    const id = await openSale([{ product: soda, quantity: 1000 }]);
    expect((await onScreen(id)).total).toBe(1800);
    vi.setSystemTime(new Date(2026, 11, 27, 0, 0));
    await expect(pay(id, 1800)).rejects.toMatchObject({ reason: "sale_changed" });
    expect((await driver.all(`SELECT 1 FROM sales`)).length).toBe(0);
    expect((await pay(id, 2000)).promotions).toEqual([]);
  });
  it("never touches a finished sale", async () => {
    await store.prices.savePromotion(twoForOne, "p");
    const sale = await sell([{ product: soda, quantity: 2000 }]);
    await store.prices.savePromotion({ ...twoForOne, name: "Otra", get: 1, buy: 3 }, "p");
    await store.prices.removePromotion("p");
    expect(await store.sales.get(sale.id)).toEqual(sale);
    expect(await store.prices.promotions()).toEqual([]);
    await expect(store.prices.savePromotion(twoForOne, "p")).rejects.toMatchObject({ reason: "not_found" });
    for (const sql of [`UPDATE sale_promotions SET amount = 1`, `DELETE FROM sale_promotions`]) await expect(driver.batch([{ sql }])).rejects.toThrow("cannot change");
  });
  it("comes back as it was saved, without what was removed", async () => {
    const full = promo({ name: " Regalo ", kind: "gift", buy: 2, get: 1, value: 100_000, scope: "products", items: [{ productId: soda.id, presentationId: null }, { productId: soda.id, presentationId: box }], reward: { productId: bread.id, presentationId: null }, days: [5, 1], fromDay: "2026-12-01" });
    await store.prices.savePromotion(full, "p");
    expect(await store.prices.promotions()).toMatchObject([{ ...full, name: "Regalo", days: [1, 5], itemNames: ["Gaseosa", "Gaseosa · Caja"], rewardName: "Pan" }]);
    await store.deleteProduct(bread.id);
    expect(await store.prices.promotions()).toMatchObject([{ reward: null, rewardName: null }]);
    await store.prices.savePromotion({ ...full, days: [] }, "p").catch(() => {});
    expect((await sell([{ product: soda, quantity: 4000 }])).promoted).toBe(0);
  });
});

describe("other prices", () => {
  it("uses the price by quantity and by list, also in boxes", async () => {
    await store.prices.saveList({ name: "Mayoreo", percent: 10_000 }, "w");
    await store.prices.saveSpecials(soda.id, { byQuantity: [{ minQuantity: 6000, price: 1700 }], inLists: [{ listId: "w", presentationId: box, price: 15_000 }] });
    expect((await sell([{ product: soda, quantity: 6000 }])).lines[0]).toMatchObject({ price: 1700, regularPrice: 2000, total: 10_200, discount: 0 });
    const id = await openSale([{ product: soda, quantity: 1000 }, { product: soda, quantity: 1000, presentationId: box }]);
    await store.sales.setPriceList({ id, slot: 1 }, "w");
    const sale = await pay(id, 16_800);
    expect(sale).toMatchObject({ priceList: "Mayoreo", discount: 0, lines: [{ price: 1800 }, { price: 15_000 }] });
    await store.prices.removeList("w");
    expect((await store.sales.get(sale.id))!.priceList).toBe("Mayoreo");
    await checkAll();
  });
  it("comes with the customer and leaves with the customer", async () => {
    await store.prices.saveList({ name: "Mayoreo", percent: 10_000 }, "w");
    await store.prices.saveList({ name: "Amigos", percent: 5000 }, "f");
    const ana = await store.customers.save({ name: "Ana", phone: "", notes: "", priceListId: "w" }, "a");
    const luis = await store.customers.save({ name: "Luis", phone: "", notes: "" }, "l");
    expect(await store.customers.save({ name: "Ana M", phone: "", notes: "" }, "a")).toMatchObject({ priceListId: "w" });
    const sale = { id: "s", slot: 1, note: "" };
    expect(await store.sales.setInfo({ ...sale, customer: ana })).toBe("w");
    expect(await store.sales.setInfo({ ...sale, customer: ana, note: "hola" })).toBe("w");
    expect(await store.sales.setInfo({ ...sale, customer: luis })).toBeNull();
    await store.sales.setPriceList(sale, "f");
    // Chosen by hand, it stays, unless the next customer has one
    expect(await store.sales.setInfo({ ...sale, customer: null })).toBe("f");
    expect(await store.sales.setInfo({ ...sale, customer: ana })).toBe("w");
    await store.prices.removeList("w");
    expect((await store.sales.listOpen())[0]).toMatchObject({ priceListId: null, customer: { id: "a" } });
    expect((await store.customers.list({ limit: 1 }))[0]).toMatchObject({ priceListId: null });
  });
  it("refuses what makes no sense", async () => {
    const save = (byQuantity: Array<{ minQuantity: number; price: number }>) => store.prices.saveSpecials(soda.id, { byQuantity, inLists: [] });
    await expect(save([{ minQuantity: 0, price: 1 }])).rejects.toMatchObject({ reason: "invalid" });
    await expect(save([{ minQuantity: 5, price: 1 }, { minQuantity: 5, price: 2 }])).rejects.toMatchObject({ reason: "invalid" });
    await expect(store.prices.savePromotion(promo({ value: 0 }), "p")).rejects.toMatchObject({ reason: "invalid" });
    await expect(store.prices.saveList({ name: "", percent: 0 }, "w")).rejects.toMatchObject({ reason: "invalid" });
    await expect(store.sales.setPriceList({ id: "s", slot: 1 }, "x")).rejects.toMatchObject({ reason: "not_found" });
  });
  it("does nothing while that part is off", async () => {
    await store.prices.savePromotion(promo({}), "p");
    await store.prices.saveList({ name: "Mayoreo", percent: 10_000 }, "w");
    await store.saveLook({ modulesOff: ["promos"] });
    expect(await store.prices.book()).toBe(NO_SPECIALS);
    const id = await openSale([{ product: soda, quantity: 1000 }]);
    await store.customers.save({ name: "Ana", phone: "", notes: "", priceListId: "w" }, "a");
    await store.sales.setInfo({ id, slot: 1, customer: { id: "a", name: "Ana" }, note: "" });
    expect(await pay(id, 2000)).toMatchObject({ total: 2000, priceList: null, promoted: 0 });
  });
  it("follows the main currency", async () => {
    await store.prices.savePromotion(promo({ kind: "total", valueKind: "amount", value: 150, minTotal: 1050 }), "t");
    await store.prices.savePromotion(promo({}), "p");
    await store.prices.saveSpecials(soda.id, { byQuantity: [{ minQuantity: 5000, price: 1700 }], inLists: [] });
    await store.saveBusiness({ ...business, baseCurrency: "CLP", secondCurrency: null, exchangeRate: null }, { keepPriceNumbers: true });
    expect(await store.prices.promotions()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "t", value: 2, minTotal: 11 }), expect.objectContaining({ id: "p", value: 10_000, minTotal: 0 })]));
    expect((await store.prices.specials(soda.id)).byQuantity).toEqual([{ minQuantity: 5000, price: 17 }]);
    await store.saveBusiness({ ...business }, { keepPriceNumbers: true });
    expect((await store.prices.specials(soda.id)).byQuantity).toEqual([{ minQuantity: 5000, price: 1700 }]);
  });
});

it("needs an owner to change prices, and not to use them", async () => {
  await store.prices.savePromotion(promo({}), "p");
  await store.prices.saveList({ name: "Mayoreo", percent: 10_000 }, "w");
  await store.customers.save({ name: "Ana", phone: "", notes: "", priceListId: "w" }, "a");
  await store.access.enable("Fernanda", "1111");
  await store.access.saveUser({ name: "Luis", role: "cashier", permissions: [], pin: "2222" });
  await store.access.enter((await store.access.users()).find((one) => one.name === "Luis")!.id, "2222");
  const no = { reason: "not_allowed" };
  await expect(store.prices.promotions()).rejects.toMatchObject(no);
  await expect(store.prices.savePromotion(promo({}), "x")).rejects.toMatchObject(no);
  await expect(store.prices.removePromotion("p")).rejects.toMatchObject(no);
  await expect(store.prices.saveList({ name: "X", percent: 0 }, "x")).rejects.toMatchObject(no);
  await expect(store.prices.removeList("w")).rejects.toMatchObject(no);
  await expect(store.prices.saveSpecials(soda.id, { byQuantity: [], inLists: [] })).rejects.toMatchObject(no);
  await expect(store.customers.save({ name: "Eva", phone: "", notes: "", priceListId: "w" }, "e")).rejects.toMatchObject(no);
  await store.customers.save({ name: "Ana María", phone: "", notes: "", priceListId: "w" }, "a");
  const id = await openSale([{ product: soda, quantity: 1000 }]);
  await expect(store.sales.setPriceList({ id, slot: 1 }, "w")).rejects.toMatchObject(no);
  expect(await pay(id, 1800)).toMatchObject({ by: "Luis", promoted: 200 });
  await store.access.approve("discount", "1111");
  await store.sales.setPriceList({ id: "n", slot: 1 }, "w");
});

it("leaves every sale with its promotions or not made when the power goes out", async () => {
  await store.prices.savePromotion(twoForOne, "p");
  const said: string[] = [];
  for (let round = 0; round < 5; round++) {
    driver.close();
    const child = spawn(process.execPath, [fileURLToPath(new URL("promo-writer.ts", import.meta.url)), path], { stdio: ["ignore", "pipe", "pipe"] });
    let errors = "";
    const before = said.length;
    child.stderr.on("data", (text) => { errors += text; });
    child.stdout.on("data", (text) => { said.push(...String(text).split("\n").filter((id) => id.length === 36)); });
    child.stdout.once("data", () => setTimeout(() => child.kill("SIGKILL"), 40 + round * 37));
    await new Promise((done) => child.once("close", done));
    expect(said.length, errors).toBeGreaterThan(before);
    driver = new NodeSqliteDriver(path);
    store = await Store.open(driver);
    await checkAll();
    expect(await driver.all(`SELECT id FROM sales s WHERE promoted = 0`)).toEqual([]);
  }
  const saved = new Set((await driver.all<{ id: string }>(`SELECT id FROM sales UNION ALL SELECT id FROM refunds`)).map((row) => row.id));
  expect(said.filter((id) => !saved.has(id))).toEqual([]);
}, 30_000);

it("comes from the version before without changing a sale", async () => {
  const old = new NodeSqliteDriver(join(folder, "old.db"));
  await migrate(old, MIGRATIONS.slice(0, 9));
  const stamp = `'2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z', 'd'`;
  await old.batch([
    { sql: `INSERT INTO business (name, phone, address, base_currency, number_format, prices_include_tax, cash_rounding, ticket_message, id, created_at, updated_at, device_id) VALUES ('Vieja', '', '', 'NIO', 'comma-dot', 1, 0, '', 'b', ${stamp})` },
    { sql: `INSERT INTO customers (id, name, name_search, phone, phone_digits, notes, created_at, updated_at, device_id) VALUES ('c', 'Ana', 'ana', '', '', '', ${stamp})` },
    { sql: `INSERT INTO shifts VALUES ('t', 1, ${stamp})` },
    { sql: `INSERT INTO sales (id, number, base_currency, prices_include_tax, total, tax, rounding, discount, customer_id, shift_id, created_at, updated_at, device_id) VALUES ('s', 1, 'NIO', 1, 900, 0, 0, 100, 'c', 't', ${stamp})` },
    { sql: `INSERT INTO open_sales (id, slot, customer_id, note, created_at, updated_at, device_id) VALUES ('o', 1, 'c', 'nota', ${stamp})` },
  ]);
  const next = await Store.open(old);
  expect(await next.sales.get("s")).toMatchObject({ total: 900, discount: 100, promoted: 0, priceList: null, promotions: [] });
  expect(await next.sales.listOpen()).toMatchObject([{ id: "o", note: "nota", priceListId: null, customer: { name: "Ana" } }]);
  expect(await next.prices.book()).toMatchObject({ lists: [], promotions: [] });
  old.close();
});
