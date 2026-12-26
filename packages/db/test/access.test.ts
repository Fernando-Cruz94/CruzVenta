import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inCash } from "@cruzventa/core";
import type { Action, Permission, Product, ProductInput } from "@cruzventa/core";
import { itemsLeft, migrate, MIGRATIONS, refundAmounts, Store, type RefundInput, type RefundItem, type SaleDetail } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business, checkDrawer, checkRefunds } from "./helpers.ts";

const uuid = () => crypto.randomUUID();
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;

const input = (extra: Partial<ProductInput> = {}): ProductInput => ({ name: "Frijol", code: null, categoryId: null, taxId: null, cost: 1000, price: 2000, ...extra });
const stockOf = async (product: Product) => (await store.getProduct(product.id))!.stock;
type Line = { product: Product; quantity: number; presentationId?: string };
async function openSale(lines: Line[]) {
  const id = uuid();
  await store.sales.saveOpen({ id, slot: 1, lines: lines.map(({ product, ...line }) => ({ id: uuid(), productId: product.id, name: "", price: 0, taxId: null, ...line })) });
  return id;
}
const pay = (id: string, total: number, currency = "NIO") => store.sales.complete(id, inCash({ currency, received: 1_000_000, changeCurrency: "NIO" }), total);
const sell = async (lines: Line[], total: number, currency?: string) => pay(await openSale(lines), total, currency);
async function giveBack(sale: SaleDetail, items: RefundItem[] | "all", extra: Partial<RefundInput> = {}) {
  const fresh = (await store.sales.get(sale.id))!;
  const currency = extra.currency ?? "NIO";
  const list = items === "all" ? itemsLeft(fresh) : items;
  const amounts = refundAmounts(fresh, list, (await store.getBusiness())!, currency);
  return store.refunds.save(uuid(), sale.id, { kind: items === "all" ? "cancel" : "return", reason: "mistake", note: "", currency, items: list, ...extra }, amounts?.amount ?? 0);
}
const item = (sale: SaleDetail, position: number, quantity: number, damaged = false): RefundItem => ({ lineId: sale.lines[position]!.id, quantity, damaged });
const drawer = async (currency: string) => (await driver.all<{ sum: number }>(`SELECT COALESCE(SUM(amount), 0) AS sum FROM drawer WHERE currency = ?`, [currency]))[0]!.sum;
async function checkAll() {
  await checkDrawer(driver);
  await checkRefunds(driver);
}
async function reopen() {
  driver.close();
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  path = join(folder, "test.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  await store.saveBusiness(business);
  await store.cash.open(uuid(), [{ currency: "NIO", amount: 0 }, { currency: "USD", amount: 0 }]);
});
afterEach(() => {
  vi.restoreAllMocks();
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

describe("cancelling and returning", () => {
  it("puts the money and the products back, once", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 50_000, presentations: [{ id: uuid(), name: "Caja", units: 24_000, price: 40_000, code: null }] }));
    const [box] = await store.presentations(beans.id);
    const sale = await sell([{ product: beans, quantity: 3000 }, { product: beans, quantity: 1000, presentationId: box!.id }], 46_000);
    expect(await stockOf(beans)).toBe(23_000);
    const id = uuid();
    const cancel = { kind: "cancel" as const, reason: "mistake" as const, note: "", currency: "NIO", items: [] };
    const done = await store.refunds.save(id, sale.id, cancel, 46_000);
    await store.refunds.save(id, sale.id, cancel, 46_000);
    expect(done).toMatchObject({ cancelled: true, refunded: 46_000, total: 46_000, refunds: [{ amount: 46_000, currency: "NIO" }] });
    expect([await stockOf(beans), await drawer("NIO")]).toEqual([50_000, 0]);
    await expect(store.refunds.save(uuid(), sale.id, cancel, 46_000)).rejects.toThrow("already_returned");
    expect(await store.stock.history(beans.id, 10)).toHaveLength(5);
    await checkAll();
  });

  it("returns a part, and what is damaged does not go back to the shelf", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 10_000 }));
    const sale = await sell([{ product: beans, quantity: 4000 }], 8000);
    const after = await giveBack(sale, [item(sale, 0, 1000)]);
    expect(after).toMatchObject({ cancelled: false, refunded: 2000, lines: [{ returned: 1000 }] });
    await giveBack(sale, [item(sale, 0, 2000, true)], { reason: "damaged" });
    expect(await stockOf(beans)).toBe(7000);
    expect((await store.stock.history(beans.id, 2)).map((move) => [move.kind, move.quantity])).toEqual([["waste", -2000], ["refund", 2000]]);
    await expect(giveBack(sale, [item(sale, 0, 1001)])).rejects.toThrow("invalid");
    // Cancelling takes only what is left.
    expect(await giveBack(sale, "all")).toMatchObject({ cancelled: true, refunded: 8000 });
    expect([await stockOf(beans), await drawer("NIO")]).toEqual([8000, 0]);
    await checkAll();
  });

  it("gives back dollars with the rate of the sale", async () => {
    const beans = await store.saveProduct(input({ price: 3660 }));
    const id = await openSale([{ product: beans, quantity: 5000 }]);
    const sale = await store.sales.complete(id, inCash({ currency: "USD", received: 500, changeCurrency: "NIO" }), 18_300);
    await store.saveBusiness({ ...business, exchangeRate: 40_000_000 });
    await giveBack(sale, [item(sale, 0, 2000)], { currency: "USD" });
    expect(await drawer("USD")).toBe(300);
    await giveBack(sale, "all", { currency: "USD" });
    expect([await drawer("USD"), await drawer("NIO")]).toEqual([0, 0]);
    await checkAll();
  });

  it("works with a sale from another shift, and shows in the count of today", async () => {
    const beans = await store.saveProduct(input());
    const sale = await sell([{ product: beans, quantity: 1000 }], 2000);
    const count = (amount: number) => [{ currency: "NIO", pieces: [], other: amount }, { currency: "USD", pieces: [], other: 0 }];
    await store.cash.close((await store.cash.current())!.id, count(2000), "");
    await expect(giveBack(sale, "all")).rejects.toThrow("no_shift");
    const shift = await store.cash.open(uuid(), [{ currency: "NIO", amount: 5000 }]);
    await giveBack(sale, "all");
    const report = await store.cash.close(shift.id, count(3000), "");
    expect(report.currencies[0]).toMatchObject({ opening: 5000, sales: 0, refunds: 2000, expected: 3000, counted: 3000 });
    await checkAll();
  });

  it("refuses what does not match, and leaves everything as it was", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 10_000 }));
    const [sale, other] = [await sell([{ product: beans, quantity: 1000 }], 2000), await sell([{ product: beans, quantity: 1000 }], 2000)];
    const base = { kind: "return" as const, reason: "mistake" as const, note: "", currency: "NIO", items: [item(sale, 0, 1000)] };
    await expect(store.refunds.save(uuid(), sale.id, base, 1999)).rejects.toThrow("sale_changed");
    await expect(store.refunds.save(uuid(), sale.id, { ...base, reason: "other" }, 2000)).rejects.toThrow("invalid");
    await expect(store.refunds.save(uuid(), sale.id, { ...base, items: [item(other, 0, 1000)] }, 2000)).rejects.toThrow("invalid");
    await expect(store.refunds.save(uuid(), sale.id, { ...base, items: [...base.items, ...base.items] }, 4000)).rejects.toThrow("invalid");
    await expect(store.refunds.save(uuid(), sale.id, { ...base, currency: "EUR" }, 2000)).rejects.toThrow("invalid");
    expect([await stockOf(beans), await drawer("NIO"), (await driver.all(`SELECT 1 FROM refunds`)).length]).toEqual([8000, 4000, 0]);
    // Two windows that return the same thing: the database only lets one through.
    await giveBack(sale, base.items);
    await expect(driver.batch([{ sql: `INSERT INTO refund_lines SELECT 'x', refund_id, sale_line_id, 1, 0, 0, 0, created_at, updated_at, device_id FROM refund_lines LIMIT 1` }])).rejects.toThrow();
    await expect(driver.batch([{ sql: `DELETE FROM refunds` }])).rejects.toThrow("cannot change");
    await checkAll();
  });

  it("accepts sales from before the stock existed", async () => {
    const beans = await store.saveProduct(input());
    const sale = await sell([{ product: beans, quantity: 2000 }], 4000);
    await driver.batch([{ sql: `DROP TRIGGER sale_lines_no_update` }, { sql: `UPDATE sale_lines SET stock_quantity = NULL` }]);
    await store.stock.set(uuid(), beans.id, 5000);
    await giveBack(sale, [item(sale, 0, 1000)]);
    expect(await stockOf(beans)).toBe(6000);
  });
});

describe("discounts", () => {
  it("come off the sale, its lines and what is returned", async () => {
    const tax = await store.saveTax({ name: "IVA", rate: 15_000 });
    const [beans, rice] = [await store.saveProduct(input({ taxId: tax })), await store.saveProduct(input({ name: "Arroz", price: 1333 }))];
    const id = await openSale([{ product: beans, quantity: 1000 }, { product: rice, quantity: 3000 }]);
    await store.sales.setDiscount(id, { kind: "percent", value: 10_000 }, 5999);
    expect((await store.sales.listOpen())[0]!.discount).toEqual({ kind: "percent", value: 10_000, gross: 5999 });
    await expect(pay(id, 5999)).rejects.toThrow("sale_changed");
    const sale = await pay(id, 5399);
    expect(sale).toMatchObject({ total: 5399, discount: 600, tax: 235, lines: [{ total: 1800, discount: 200 }, { total: 3599, discount: 400 }] });
    await giveBack(sale, [item(sale, 1, 1000)]);
    await giveBack(sale, "all");
    expect(await drawer("NIO")).toBe(0);
    await checkAll();
  });

  it("stop counting when the sale changes", async () => {
    const beans = await store.saveProduct(input());
    const id = await openSale([{ product: beans, quantity: 1000 }]);
    await store.sales.setDiscount(id, { kind: "amount", value: 1000 }, 2000);
    const [sale] = await store.sales.listOpen();
    await store.sales.saveOpen({ ...sale!, lines: [{ ...sale!.lines[0]!, quantity: 9000 }] });
    expect(await pay(id, 18_000)).toMatchObject({ total: 18_000, discount: 0 });
    await expect(store.sales.setDiscount(uuid(), { kind: "amount", value: 2001 }, 2000)).rejects.toThrow("invalid");
  });

  it("can give everything away", async () => {
    const beans = await store.saveProduct(input());
    const id = await openSale([{ product: beans, quantity: 1000 }]);
    await store.sales.setDiscount(id, { kind: "amount", value: 2000 }, 2000);
    const sale = await store.sales.complete(id, inCash({ currency: "NIO", received: 0, changeCurrency: "NIO" }), 0);
    expect(await giveBack(sale, "all")).toMatchObject({ cancelled: true, refunds: [{ amount: 0 }] });
    await checkAll();
  });
});

describe("people", () => {
  const cashier = (permissions: Permission[] = []) => store.access.saveUser({ name: "Luis", role: "cashier", permissions, pin: "2222" });
  const refused = async (work: Promise<unknown>) => expect(work).rejects.toThrow("not_allowed");

  it("changes nothing until the PIN is turned on", async () => {
    const { access } = store;
    expect([access.enabled, access.user, access.can("users"), await access.users()]).toEqual([false, null, true, []]);
    const code = await access.enable("Fernanda", "1111");
    expect(code).toMatch(/^.{4}-.{4}-.{4}$/);
    expect(access.user).toMatchObject({ name: "Fernanda", role: "owner" });
    await reopen();
    expect([store.access.enabled, store.access.user]).toEqual([true, null]);
    await refused(store.saveProduct(input()));
    await refused(store.cash.close((await store.cash.current())!.id, [], ""));
    // Nothing that is saved gives the PIN or the code away.
    const saved = JSON.stringify([await driver.all(`SELECT * FROM users`), await driver.all(`SELECT * FROM access`), await driver.all(`SELECT * FROM activity`)]);
    expect(saved.includes("1111") || saved.includes(code)).toBe(false);
  });

  it("lets a cashier sell and count, and nothing else", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 10_000 }));
    const owner = await store.access.enable("Fernanda", "1111");
    expect(owner).toBeTruthy();
    const luis = await cashier();
    await store.access.enter(luis.id, "2222");
    const sale = await sell([{ product: beans, quantity: 1000 }], 2000);
    expect(sale.by).toBe("Luis");
    await store.cash.move(uuid(), { kind: "in", reason: "change", currency: "NIO", amount: 100, note: "" });
    const money = { currency: "NIO", amount: 100 };
    const move = { productId: beans.id, kind: "house" as const, reason: null, note: "", quantity: 1000 };
    const attempts: Array<() => Promise<unknown>> = [
      () => store.saveProduct(input({ price: 1 }), beans.id), () => store.saveProduct(input({ name: "x" })), () => store.deleteProduct(beans.id),
      () => store.saveCategory({ name: "x", color: "clay" }), () => store.deleteCategory("x"), () => store.saveTax({ name: "x", rate: 1 }), () => store.deleteTax("x"),
      () => store.saveBusiness(business), () => store.stock.move(uuid(), move), () => store.stock.set(uuid(), beans.id, 1), () => store.stock.startCount(uuid(), null, false),
      () => store.stock.countItem("x", beans.id, 1), () => store.stock.finishCount("x"), () => store.stock.discardCount("x"),
      () => store.cash.move(uuid(), { ...money, kind: "out", reason: "owner", note: "" }), () => store.cash.exchange(uuid(), money, { currency: "USD", amount: 1 }),
      () => giveBack(sale, "all"), () => store.sales.setDiscount("x", { kind: "amount", value: 1 }, 2), () => store.access.activity({ limit: 1 }),
      () => cashier(), () => store.access.removeUser(luis.id), () => store.access.disable(), () => store.access.renewCode(), () => store.access.setLockMinutes(0),
    ];
    for (const attempt of attempts) await refused(attempt());
    expect(await store.getProduct(beans.id)).toMatchObject({ price: 2000, stock: 9000 });
    const shift = (await store.cash.current())!;
    expect(await store.cash.close(shift.id, [{ currency: "NIO", pieces: [], other: 2100 }, { currency: "USD", pieces: [], other: 0 }], "")).toMatchObject({ closedBy: "Luis", openedBy: null });
  });

  it("gives each permission only what it says", async () => {
    const beans = await store.saveProduct(input({ tracked: true, startStock: 10_000 }));
    await store.access.enable("Fernanda", "1111");
    const luis = await cashier(["stock"]);
    await store.access.enter(luis.id, "2222");
    await store.stock.set(uuid(), beans.id, 7000);
    expect((await store.stock.history(beans.id, 1))[0]).toMatchObject({ by: "Luis", kind: "adjust" });
    await refused(store.saveProduct(input(), beans.id));
    expect((["products", "stock", "cash_out", "costs", "refund", "discount"] as Action[]).filter((action) => store.access.can(action))).toEqual(["stock"]);
  });

  it("lets an owner approve one thing with the PIN", async () => {
    const beans = await store.saveProduct(input());
    await store.access.enable("Fernanda", "1111");
    await store.access.enter((await cashier()).id, "2222");
    const id = await openSale([{ product: beans, quantity: 1000 }]);
    await expect(store.access.approve("discount", "2222")).rejects.toThrow("pin_wrong");
    await refused(store.sales.setDiscount(id, { kind: "amount", value: 500 }, 2000));
    await store.access.approve("discount", "1111");
    await store.sales.setDiscount(id, { kind: "amount", value: 500 }, 2000);
    const sale = await pay(id, 1500);
    await refused(giveBack(sale, "all"));
    await store.access.approve("refund", "1111");
    await giveBack(sale, "all");
    store.access.forget();
    await refused(giveBack(sale, "all"));
    await store.access.enter((await store.access.users())[0]!.id, "1111");
    const log = await store.access.activity({ limit: 5 });
    expect(log.map(({ kind, user, approvedBy, number }) => [kind, user, approvedBy, number])).toEqual([
      ["cancel", "Luis", "Fernanda", 1], ["discount", "Luis", "Fernanda", 1], ["sale", "Luis", null, 1], ["user_new", "Fernanda", null, null], ["pin_on", "Fernanda", null, null]]);
    expect((await store.access.activity({ limit: 50, important: true })).some((one) => one.kind === "sale")).toBe(false);
    await expect(driver.batch([{ sql: `DELETE FROM activity` }])).rejects.toThrow("cannot change");
  });

  it("notes every price that changes, also the one of a box", async () => {
    const box = { id: uuid(), name: "Caja", units: 24_000, price: 40_000, code: null };
    const beans = await store.saveProduct(input({ presentations: [box] }));
    await store.saveProduct(input({ price: 2100, presentations: [{ ...box, price: 39_000 }] }), beans.id);
    await store.saveProduct(input({ price: 2100, cost: 900 }), beans.id);
    expect((await store.access.activity({ limit: 4 })).map(({ kind, detail }) => [kind, detail.name, detail.from, detail.to])).toEqual([
      ["product_changed", "Frijol", undefined, undefined], ["product_price", "Frijol · Caja", 40_000, 39_000], ["product_price", "Frijol", 2000, 2100], ["product_new", "Frijol", undefined, undefined]]);
  });

  it("stops whoever tries many PINs, also after closing the program", async () => {
    await store.access.enable("Fernanda", "1111");
    const [owner] = await store.access.users();
    store.access.leave();
    for (let n = 0; n < 4; n++) await expect(store.access.enter(owner!.id, "0000")).rejects.toMatchObject({ reason: "pin_wrong" });
    await expect(store.access.enter(owner!.id, "0000")).rejects.toMatchObject({ reason: "pin_wait", detail: "30" });
    await reopen();
    await expect(store.access.enter(owner!.id, "1111")).rejects.toMatchObject({ reason: "pin_wait" });
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 31_000);
    await store.access.enter(owner!.id, "1111");
    await expect(store.access.enter(owner!.id, "0000")).rejects.toMatchObject({ reason: "pin_wrong" });
  });

  it("opens with the recovery code when the PIN is forgotten, once", async () => {
    const code = await store.access.enable("Fernanda", "1111");
    const [owner] = await store.access.users();
    const luis = await cashier();
    store.access.leave();
    await expect(store.access.recover("AAAA-AAAA-AAAA", owner!.id, "3333")).rejects.toThrow("pin_wrong");
    await expect(store.access.recover(code, luis.id, "3333")).rejects.toThrow("not_found");
    const next = await store.access.recover(code.toLowerCase().replaceAll("-", " "), owner!.id, "3333");
    store.access.leave();
    await expect(store.access.recover(code, owner!.id, "4444")).rejects.toThrow("pin_wrong");
    await store.access.enter(owner!.id, "3333");
    const last = await store.access.renewCode();
    await expect(store.access.recover(next, owner!.id, "4444")).rejects.toThrow("pin_wrong");
    await store.access.recover(last, owner!.id, "4444");
  });

  it("always keeps one owner, and can be turned off and on", async () => {
    await store.access.enable("Fernanda", "1111");
    const owner = store.access.user!;
    await expect(store.access.saveUser({ ...owner, role: "cashier", pin: null }, owner.id)).rejects.toThrow("last_owner");
    await expect(store.access.saveUser({ name: " fernanda", role: "owner", permissions: [], pin: "5555" })).rejects.toThrow("name_taken");
    const luis = await cashier();
    const sold = await sell([{ product: await store.saveProduct(input()), quantity: 1000 }], 2000);
    await store.access.removeUser(luis.id);
    await expect(store.access.enter(luis.id, "2222")).rejects.toThrow("not_found");
    expect((await store.sales.get(sold.id))!.by).toBe("Fernanda");
    await store.access.disable();
    expect([store.access.enabled, store.access.can("users")]).toEqual([false, true]);
    await store.access.enable("Fer", "9999");
    expect(await store.access.users()).toMatchObject([{ id: owner.id, name: "Fer" }]);
  });
});

it("keeps everything from the version before", async () => {
  const old = new NodeSqliteDriver(join(folder, "old.db"));
  await migrate(old, MIGRATIONS.slice(0, 4));
  const now = "2026-12-23T10:00:00.000Z";
  const add = (sql: string) => ({ sql: sql.replaceAll("NOW", `'${now}', '${now}'`) });
  await old.batch([
    add(`INSERT INTO products (id, name, name_search, cost, price, tracked, created_at, updated_at, device_id) VALUES ('p', 'Arroz', 'arroz', 100, 200, 1, NOW, 'd')`),
    add(`INSERT INTO shifts VALUES ('t', 1, NOW, 'd')`),
    add(`INSERT INTO sales (id, number, base_currency, prices_include_tax, total, tax, rounding, shift_id, created_at, updated_at, device_id) VALUES ('s', 1, 'NIO', 1, 200, 0, 0, 't', NOW, 'd')`),
    add(`INSERT INTO sale_lines (id, sale_id, position, product_id, name, price, quantity, tax_rate, tax, total, stock_quantity, created_at, updated_at, device_id) VALUES ('l', 's', 0, 'p', 'Arroz', 200, 1000, 0, 0, 200, 1000, NOW, 'd')`),
    add(`INSERT INTO payments VALUES ('y', 's', 'received', 'cash', 'NIO', 1000000, 200, 200, NOW, 'd')`),
    add(`INSERT INTO stock_movements (id, product_id, kind, note, quantity, currency, sale_line_id, created_at, updated_at, device_id) VALUES ('m', 'p', 'sale', '', -1000, 'NIO', 'l', NOW, 'd')`),
    add(`INSERT INTO open_sales (id, slot, created_at, updated_at, device_id) VALUES ('o', 1, NOW, 'd')`),
    add(`INSERT INTO local_meta VALUES ('device_id', 'd')`),
  ]);
  const upgraded = await Store.open(old);
  await upgraded.saveBusiness(business);
  const sale = (await upgraded.sales.get("s"))!;
  expect(sale).toMatchObject({ total: 200, discount: 0, cancelled: false, refunded: 0, by: null, refunds: [] });
  expect(await upgraded.sales.listOpen()).toMatchObject([{ id: "o", slot: 1, lines: [], discount: null }]);
  await upgraded.refunds.save(uuid(), "s", { kind: "cancel", reason: "mistake", note: "", currency: "NIO", items: [] }, 200);
  expect((await upgraded.getProduct("p"))!.stock).toBe(0);
  expect(await old.all(`SELECT SUM(amount) AS sum FROM drawer`)).toEqual([{ sum: 0 }]);
  old.close();
});

it("stays whole when the program is killed while returning", async () => {
  await store.saveProduct(input({ price: 1999, tracked: true, startStock: 50_000 }));
  driver.close();
  const said: string[] = [];
  for (let round = 0; round < 6; round++) {
    await new Promise<void>((done, fail) => {
      const child = spawn(process.execPath, [fileURLToPath(new URL("refund-writer.ts", import.meta.url)), path], { stdio: ["ignore", "pipe", "pipe"] });
      let errors = "";
      child.stderr.on("data", (text) => { errors += text; });
      child.stdout.on("data", (text) => { said.push(...String(text).split("\n").filter((id) => id.length === 36)); });
      child.stdout.once("data", () => setTimeout(() => child.kill("SIGKILL"), 40 + round * 37));
      child.on("exit", (code) => (code ? fail(new Error(errors)) : done()));
    });
    driver = new NodeSqliteDriver(path);
    store = await Store.open(driver);
    await checkAll();
    const saved = new Set((await driver.all<{ id: string }>(`SELECT id FROM sales UNION ALL SELECT id FROM refunds`)).map((row) => row.id));
    expect(said.filter((id) => !saved.has(id))).toEqual([]);
    driver.close();
  }
  expect(said.length).toBeGreaterThan(12);
}, 30_000);
