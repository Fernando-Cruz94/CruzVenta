import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inCash, type Product, type ProductRow } from "@cruzventa/core";
import { itemsLeft, migrate, MIGRATIONS, refundAmounts, Store, type SaleCustomer } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business, checkBills, checkDrawer, checkRefunds, checkReports } from "./helpers.ts";

const uuid = () => crypto.randomUUID();
const always = ["2000-01-01T00:00:00.000Z", "2100-01-01T00:00:00.000Z"] as const;
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;
let cola: Product;

const person = (name: string, phone = "", notes = "") => store.customers.save({ name, phone, notes }, uuid());
async function sell(customer: SaleCustomer | null = null, note = "", quantity = 1000) {
  const id = uuid();
  await store.sales.setInfo({ id, slot: 1, customer, note });
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: uuid(), productId: cola.id, name: "", price: 0, taxId: null, quantity }] });
  const total = (cola.price * quantity) / 1000;
  return store.sales.complete(id, inCash({ currency: "NIO", received: total, changeCurrency: "NIO" }), total);
}
async function giveBack(saleId: string, kind: "cancel" | "return", quantity?: number) {
  const sale = (await store.sales.get(saleId))!;
  const items = itemsLeft(sale).map((item) => ({ ...item, quantity: quantity ?? item.quantity }));
  const { amount } = refundAmounts(sale, items, (await store.getBusiness())!, "NIO")!;
  return store.refunds.save(uuid(), saleId, { kind, reason: "mistake", note: "", currency: "NIO", items }, amount);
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
  await store.cash.open(uuid(), [{ currency: "NIO", amount: 100_000 }, { currency: "USD", amount: 0 }]);
  cola = await store.saveProduct({ name: "Cola", code: "7501", categoryId: null, taxId: null, cost: 1000, price: 1500, tracked: true, startStock: 50_000 });
});
afterEach(() => {
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

describe("customers", () => {
  it("are found by part of the name or the phone", async () => {
    await person("María Núñez", "8888-1234", "Vive al lado");
    await person("Mario 100%", "+505 7777 0000");
    const names = async (text: string) => (await store.customers.list({ text, limit: 10 })).map((one) => one.name);
    expect(await names("")).toEqual(["María Núñez", "Mario 100%"]);
    expect(await names("nunez mar")).toEqual(["María Núñez"]);
    expect(await names("88881")).toEqual(["María Núñez"]);
    expect(await names("7777-00")).toEqual(["Mario 100%"]);
    expect(await names("0%")).toEqual(["Mario 100%"]);
    expect(await names("_")).toEqual([]);
    expect(await store.customers.count("mar")).toBe(2);
  });
  it("are created once, changed, and refused without a name", async () => {
    const id = uuid();
    await store.customers.save({ name: " Ana  López ", phone: "1", notes: "" }, id);
    await store.customers.save({ name: "Ana López", phone: "2", notes: "x" }, id);
    expect(await store.customers.list({ limit: 9 })).toEqual([{ id, name: "Ana López", phone: "2", notes: "x", priceListId: null }]);
    await expect(store.customers.save({ name: "", phone: "", notes: "" }, uuid())).rejects.toThrow("invalid");
  });
  it("stay in the sale with its note, also after the power goes out", async () => {
    const ana = await person("Ana");
    const id = uuid();
    await store.sales.setInfo({ id, slot: 1, customer: ana, note: "  Sin   hielo " });
    await store.sales.saveOpen({ id, slot: 1, lines: [{ id: uuid(), productId: cola.id, name: "", price: 0, taxId: null, quantity: 1000 }] });
    driver.close();
    driver = new NodeSqliteDriver(path);
    store = await Store.open(driver);
    expect(await store.sales.listOpen()).toMatchObject([{ id, customer: { id: ana.id, name: "Ana" }, note: "Sin hielo" }]);
    const done = await store.sales.complete(id, inCash({ currency: "NIO", received: 1500, changeCurrency: "NIO" }), 1500);
    expect(done).toMatchObject({ customer: { id: ana.id, name: "Ana" }, note: "Sin hielo" });
    await expect(driver.batch([{ sql: `UPDATE sales SET customer_id = NULL` }])).rejects.toThrow();
    // Without a customer everything works the same.
    expect(await sell()).toMatchObject({ customer: null, note: "" });
    await checkAll();
  });
  it("have a history that takes off what came back", async () => {
    const [ana, luis] = [await person("Ana"), await person("Luis")];
    const [first, second] = [await sell(ana, "", 3000), await sell(ana)];
    await sell(luis);
    await sell();
    await giveBack(first.id, "return", 1000);
    await giveBack(second.id, "cancel");
    expect(await store.customers.summary(ana.id)).toEqual({ count: 1, totals: [{ currency: "NIO", amount: 3000 }], lastAt: first.createdAt });
    expect((await store.sales.list(10, ana.id)).map((sale) => [sale.id, sale.cancelled])).toEqual([[second.id, true], [first.id, false]]);
    const report = await store.reports.sales({ marks: [...always], currency: "NIO" });
    expect(report.customers.map(({ name, total }) => [name, total])).toEqual([["Ana", 3000], [null, 1500], ["Luis", 1500]]);
    expect(report.customers.reduce((sum, one) => sum + one.total, 0)).toBe(report.total);
    await checkAll();
  });
  it("leave the list, but not their sales", async () => {
    const ana = await person("Ana");
    const sale = await sell(ana);
    const open = uuid();
    await store.sales.setInfo({ id: open, slot: 1, customer: ana, note: "" });
    await store.customers.remove(ana.id);
    expect(await store.customers.count()).toBe(0);
    expect((await store.sales.get(sale.id))!.customer).toEqual({ id: ana.id, name: "Ana" });
    expect((await store.sales.listOpen())[0]!.customer).toBeNull();
    await expect(store.customers.remove(ana.id)).rejects.toThrow("not_found");
    await expect(store.customers.save({ name: "Ana", phone: "", notes: "" }, ana.id)).rejects.toThrow("not_found");
  });
  it("can be written by anybody, but only an owner removes them or takes the data out", async () => {
    await store.access.enable("Eva", "1111");
    const luis = await store.access.saveUser({ name: "Luis", role: "cashier", permissions: ["products", "stock", "cash_out", "costs"], pin: "2222" });
    store.access.leave();
    await expect(store.customers.list({ limit: 1 })).rejects.toThrow("not_allowed");
    await store.access.enter(luis.id, "2222");
    const ana = await person("Ana");
    for (const work of [() => store.customers.remove(ana.id), () => store.exports.customers("NIO"), () => store.exports.sales(...always), () => store.exports.bills(...always),
      () => store.exports.products(), () => store.exports.log("sales"), () => store.products.preview([]), () => store.products.save(uuid(), [])]) await expect(work()).rejects.toThrow("not_allowed");
    await store.access.approve("excel", "1111");
    await store.exports.customers("NIO");
    await store.exports.log("customers");
    store.access.leave();
    await store.access.enter((await store.access.users()).find((user) => user.name === "Eva")!.id, "1111");
    expect(await store.access.activity({ limit: 2, important: true })).toMatchObject([{ kind: "export", user: "Luis", approvedBy: "Eva", detail: { what: "customers" } }, { kind: "customer_new" }]);
  });
});

const row = (n: number, more: Partial<ProductRow> = {}): ProductRow =>
  ({ row: n, name: null, code: null, category: null, price: null, cost: null, tax: null, unit: null, stock: null, badStock: null, minStock: null, problem: null, ...more });
const catalog = () => store.listProducts({ limit: 1000 });
const issues = async (...rows: ProductRow[]) => (await store.products.preview(rows)).problems.map((one) => [one.row, one.issue, one.detail]);

describe("importing products", () => {
  it("creates and changes them at once, and leaves alone what the file does not say", async () => {
    await store.saveTax({ name: "IVA", rate: 15_000 });
    const bebidas = await store.saveCategory({ name: "Bebidas", color: "blue" });
    const bag = await store.saveProduct({ name: "Bolsa", code: null, categoryId: bebidas, taxId: null, cost: 10, price: 20 });
    const rows = [
      row(2, { code: "7501", price: 1800, stock: 999_000 }),
      row(3, { name: "  BOLSA ", code: "0044", stock: 7000, minStock: 2000 }),
      row(4, { name: "Queso", category: "lácteos", tax: "iva", unit: "lb", price: 9000, cost: 7000, stock: 2500 }),
      row(5, { name: "Crema", category: "Lácteos", price: 4000 }), row(6, { name: "Vaso", category: "BEBIDAS", price: 100 }),
    ];
    const before = await store.products.preview(rows);
    expect(before).toMatchObject({ created: [{ name: "Queso" }, { name: "Crema" }, { name: "Vaso" }], changed: [{ row: 2, name: "Cola", price: { from: 1500, to: 1800 } }, { row: 3, name: "BOLSA", price: null }],
      same: 0, problems: [], categories: ["lácteos"], stockIgnored: 1 });
    expect((await catalog())).toHaveLength(2);
    const id = uuid();
    await store.products.save(id, rows);
    await store.products.save(id, rows);
    const saved = new Map((await catalog()).map((product) => [product.name, product]));
    expect(saved.size).toBe(5);
    // What there is of a followed product only changes with movements.
    expect(saved.get("Cola")).toMatchObject({ id: cola.id, price: 1800, cost: 1000, stock: 50_000, code: "7501" });
    expect(saved.get("BOLSA")).toMatchObject({ id: bag.id, code: "0044", stock: 7000, minStock: 2000, price: 20, categoryId: bebidas });
    expect(saved.get("Queso")).toMatchObject({ unit: "lb", stock: 2500, cost: 7000 });
    expect(saved.get("Crema")).toMatchObject({ stock: null, cost: 0, taxId: null, categoryId: saved.get("Queso")!.categoryId });
    expect(saved.get("Vaso")!.categoryId).toBe(bebidas);
    expect(await store.products.preview(rows)).toMatchObject({ created: [], changed: [], same: 5 });
    await expect(store.products.save(uuid(), rows)).rejects.toThrow("invalid");
    expect(await driver.all(`SELECT detail FROM activity WHERE kind = 'import'`)).toEqual([{ detail: `{"created":3,"changed":2}` }]);
    expect(await store.listProducts({ text: "queso", limit: 5 })).toHaveLength(1);
    await checkAll();
  });
  it("says which rows cannot be saved, and saves the others", async () => {
    await store.saveProduct({ name: "Agua", code: "20", categoryId: null, taxId: null, cost: 0, price: 5, presentations: [{ id: uuid(), name: "Caja", units: 12_000, price: 50, code: "0000000000021" }] });
    for (const code of ["31", "32"]) await store.saveProduct({ name: "Pan", code, categoryId: null, taxId: null, cost: 0, price: 5 });
    const good = row(2, { name: "Sal", price: 5 });
    expect(await issues(good, row(3, { name: "sal", price: 6 }), row(4, { name: "SAL", code: "9", price: 6 }))).toEqual([[3, "name_repeated", "2"], [4, "name_repeated", "2"]]);
    expect(await issues(row(2, { code: "012345678905", name: "X", price: 1 }), row(3, { code: "0012345678905", name: "Y", price: 1 }))).toEqual([[3, "code_repeated", "2"]]);
    expect(await issues(row(2, { name: "Té", code: "91", price: 1 }), row(3, { name: "Té", code: "92", price: 1 }))).toEqual([]);
    expect(await issues(row(2, { code: "20", price: 1 }), row(3, { name: "Agua", price: 1 }))).toEqual([[3, "name_repeated", "2"]]);
    expect(await issues(row(2, { code: "000000000021", name: "Otra", price: 1 }))).toEqual([[2, "code_presentation", "000000000021"]]);
    expect(await issues(row(2, { name: "Pan", price: 1 }), row(3, { name: "Pan", code: "33", price: 1 }), row(4, { name: "Pan", code: "31", price: 1 }))).toEqual([[2, "name_twice", ""], [3, "name_other_code", "31"]]);
    expect(await issues(row(2, { code: "55", price: 1 }), row(3, { name: "Nuevo" }), row(4, { name: "Raro", price: 1, tax: "IGV" }), row(5, { name: "Malo", price: 1, badStock: "-3" }), row(6, { code: "7501", price: 2, badStock: "-3" })))
      .toEqual([[2, "name_required", ""], [3, "price_required", ""], [4, "tax_unknown", "IGV"], [5, "stock_invalid", "-3"]]);
    await store.products.save(uuid(), [good, row(3, { name: "Nuevo", category: "Nada" })]);
    expect((await catalog()).map((one) => one.name)).toContain("Sal");
    expect(await store.listCategories()).toEqual([]);
    await expect(store.products.preview(Array(10_001).fill(good))).rejects.toThrow("too_many");
  });
  it("changes nothing when it cannot finish", async () => {
    await driver.batch([{ sql: `CREATE TRIGGER fail BEFORE INSERT ON activity WHEN NEW.kind = 'import' BEGIN SELECT RAISE(ABORT, 'disk'); END` }]);
    await expect(store.products.save(uuid(), [row(2, { code: "7501", price: 9 }), row(3, { name: "Sal", price: 5, category: "Nueva", stock: 1000 })])).rejects.toThrow(/disk/);
    expect(await catalog()).toMatchObject([{ name: "Cola", price: 1500, stock: 50_000 }]);
    expect(await store.listCategories()).toEqual([]);
  });
  it("sends back to be counted what starts to be followed in the middle of a count", async () => {
    const bag = await store.saveProduct({ name: "Bolsa", code: null, categoryId: null, taxId: null, cost: 10, price: 20 });
    const count = await store.stock.startCount(uuid(), null, true);
    await store.stock.countItem(count.id, bag.id, 9000);
    await store.saveProduct({ name: "Bolsa", code: null, categoryId: null, taxId: null, cost: 10, price: 20, tracked: false }, bag.id);
    await store.products.save(uuid(), [row(2, { name: "Bolsa", stock: 4000 })]);
    expect(await driver.all(`SELECT product_id FROM stock_count_items WHERE product_id = ?`, [bag.id])).toEqual([]);
    expect((await store.getProduct(bag.id))!.stock).toBe(4000);
  });
  it("takes thousands in a moment", async () => {
    const rows = Array.from({ length: 10_000 }, (_, n) => row(n + 2, { name: `Producto ${n}`, code: `C${n}`, category: `Grupo ${n % 30}`, price: n, stock: n * 1000 }));
    const start = performance.now();
    await store.products.save(uuid(), rows);
    await store.products.save(uuid(), rows.map((one) => ({ ...one, price: one.price! + 1 })));
    expect(performance.now() - start).toBeLessThan(8000);
    expect(await store.countProducts()).toBe(10_001);
    expect(await driver.all(`SELECT COUNT(*) AS n, SUM(quantity) AS sum FROM stock_movements WHERE kind = 'initial'`)).toEqual([{ n: 10_001, sum: 49_995_000_000 + 50_000 }]);
  }, 30_000);
  it("is complete or never happened when the power goes out", async () => {
    const script = fileURLToPath(new URL("./import-writer.ts", import.meta.url));
    for (let n = 0; n < 3; n++) {
      driver.close();
      const child = spawn(process.execPath, [script, path], { stdio: ["ignore", "pipe", "inherit"] });
      const saved: string[] = [];
      await new Promise<void>((resolve) => {
        child.stdout.on("data", (chunk: Buffer) => { saved.push(...chunk.toString().split("\n").filter(Boolean)); if (saved.length > 1 + n) setTimeout(() => child.kill("SIGKILL"), n * 3); });
        child.on("close", () => resolve());
      });
      driver = new NodeSqliteDriver(path);
      store = await Store.open(driver);
      const done = (await driver.all<{ id: string }>(`SELECT subject_id AS id FROM activity WHERE kind = 'import'`)).map((one) => one.id);
      for (const id of saved.filter((one) => one.length === 36)) expect(done).toContain(id);
      // Every file brings 300 products, one category and 300 first movements.
      expect(await driver.all(`SELECT (SELECT COUNT(*) FROM products WHERE name <> 'Cola' AND tracked = 1) AS products, (SELECT COUNT(*) FROM categories) * 300 AS categories,
        (SELECT COUNT(*) FROM stock_movements WHERE kind = 'initial') - 1 AS moves`)).toMatchObject([{ products: done.length * 300, categories: done.length * 300, moves: done.length * 300 }]);
      await checkAll();
    }
  }, 60_000);
});
describe("exporting", () => {
  it("adds up to the same as the reports", async () => {
    const ana = await person("Ana", "8888");
    const sales = [await sell(ana, "Nota", 2000), await sell(), await sell(ana)];
    await giveBack(sales[1]!.id, "cancel");
    await store.bills.saveExpense(uuid(), { supplierId: null, category: "power", note: "Luz", document: "F1", at: new Date().toISOString(), dueDay: null, currency: "NIO", payment: { source: "drawer", currency: "NIO", amount: 300 }, total: 500 });
    const report = await store.reports.sales({ marks: [...always], currency: "NIO" });
    const out = await store.exports.sales(...always);
    const sum = <T>(rows: readonly T[], pick: (one: T) => number) => rows.reduce((all, one) => all + pick(one), 0);
    expect(sum(out.sales, (one) => one.total) - sum(out.refunds, (one) => one.total)).toBe(report.total);
    expect(sum(out.sales, (one) => one.cash + one.card + one.transfer)).toBe(sum(out.sales, (one) => one.total + one.rounding));
    expect(sum(out.lines, (one) => one.total)).toBe(report.charged);
    expect(sum(out.payments, (one) => (one.kind === "change" ? -one.base : one.base))).toBe(sum(out.sales, (one) => one.cash));
    expect(out.sales).toMatchObject([{ customer: "Ana", note: "Nota", cancelled: 0 }, { customer: null, cancelled: 1, refunded: 1500 }, {}]);
    expect(out.lines[0]).toMatchObject({ name: "Cola", quantity: 2000, cost: 2000 });
    const spent = await store.exports.bills(...always);
    expect(spent).toMatchObject({ bills: [{ kind: "expense", total: 500, owed: 200, category: "power" }], lines: [], payments: [{ amount: 300, source: "drawer", undone: 0 }] });
    expect(await store.exports.customers("NIO")).toMatchObject([{ name: "Ana", phone: "8888", count: 2, total: 4500 }]);
    expect((await store.exports.products()).products).toEqual([{ name: "Cola", code: "7501", category: null, price: 1500, cost: 1000, tax: null, unit: "unit", stock: 47_000, minStock: null }]);
    expect(await store.exports.sales(always[0], always[0])).toEqual({ sales: [], lines: [], payments: [], refunds: [] });
  });
});

describe("upgrade", () => {
  it("keeps the sales and the open ones from before customers existed", async () => {
    const old = new NodeSqliteDriver(join(folder, "old.db"));
    await migrate(old, MIGRATIONS.slice(0, 7));
    await old.batch([
      { sql: `INSERT INTO shifts VALUES ('t', 1, 'x', 'x', 'd')` },
      { sql: `INSERT INTO sales (id, number, base_currency, prices_include_tax, total, tax, rounding, discount, shift_id, created_at, updated_at, device_id) VALUES ('s', 1, 'NIO', 1, 100, 0, 0, 0, 't', 'x', 'x', 'd')` },
      { sql: `INSERT INTO open_sales (id, slot, created_at, updated_at, device_id) VALUES ('o', 2, 'x', 'x', 'd')` },
    ]);
    const upgraded = await Store.open(old);
    expect(await upgraded.sales.list(5)).toMatchObject([{ id: "s", total: 100, customer: null, note: "" }]);
    expect(await upgraded.sales.listOpen()).toMatchObject([{ id: "o", slot: 2, customer: null, note: "" }]);
    old.close();
  });
});
