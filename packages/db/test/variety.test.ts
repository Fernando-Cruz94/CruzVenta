import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inCash, type Product, type ProductInput } from "@cruzventa/core";
import { itemsLeft, migrate, MIGRATIONS, refundAmounts, Store, type RefundItem, type SaleDetail } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business, checkBills, checkDrawer, checkRefunds, checkReports } from "./helpers.ts";

const uuid = () => crypto.randomUUID();
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;
let coffee: Product;
let bread: Product;

const input = (extra: Partial<ProductInput>): ProductInput => ({ name: "Café", code: null, categoryId: null, taxId: null, cost: 500, price: 1500, tracked: true, startStock: 10_000, ...extra });
const stockOf = async (product: Product) => (await store.getProduct(product.id))!.stock;
async function sell(product: Product, quantity: number): Promise<SaleDetail> {
  const id = uuid();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: uuid(), productId: product.id, name: "", price: 0, taxId: null, quantity }] });
  return store.sales.complete(id, inCash({ currency: "NIO", received: 10_000_000, changeCurrency: "NIO" }), (product.price * quantity) / 1000);
}
async function giveBack(sale: SaleDetail, items: RefundItem[] = itemsLeft(sale), kind: "return" | "cancel" = "return") {
  return store.refunds.save(uuid(), sale.id, { kind, reason: "mistake", note: "", currency: "NIO", items }, refundAmounts(sale, items, (await store.getBusiness())!, "NIO")!.amount);
}
async function makeCombo(parts: Array<[Product, number]>, extra: Partial<ProductInput> = {}) {
  const combo = await store.saveProduct(input({ name: "Desayuno", cost: 0, price: 2000, tracked: false, ...extra }));
  await store.combos.save(combo.id, parts.map(([product, quantity]) => ({ productId: product.id, quantity })));
  return (await store.getProduct(combo.id))!;
}
async function checkAll() {
  await checkDrawer(driver);
  await checkRefunds(driver);
  await checkBills(driver, store);
  await checkReports(driver, store);
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-variety-"));
  path = join(folder, "data.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
  await store.saveBusiness(business);
  await store.cash.open(uuid(), [{ currency: "NIO", amount: 100_000 }]);
  coffee = await store.saveProduct(input({}));
  bread = await store.saveProduct(input({ name: "Pan", cost: 200, price: 700 }));
});
afterEach(async () => {
  await checkAll();
  await driver.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("combos", () => {
  it("takes out what it is made of, with its cost, and gives it back", async () => {
    const combo = await makeCombo([[coffee, 1000], [bread, 2000]]);
    expect(combo).toMatchObject({ comboCount: 2, cost: 900, stock: null, comboLeft: 5000 });
    const sale = await sell(combo, 2000);
    expect(sale.lines[0]!.parts).toMatchObject([{ name: "Café", quantity: 2000 }, { name: "Pan", quantity: 4000 }]);
    expect([await stockOf(coffee), await stockOf(bread)]).toEqual([8000, 6000]);
    const marks = ["2000-01-01T00:00:00.000Z", "2100-01-01T00:00:00.000Z"];
    expect((await store.reports.sales({ marks, currency: "NIO" })).profit).toBe(4000 - 1800);
    expect((await store.stock.history(bread.id, 1))[0]).toMatchObject({ kind: "combo", quantity: -4000, saleNumber: sale.number });
    expect((await store.stock.recent(10)).some((move) => move.kind === "combo")).toBe(false);
    // Changing the combo later does not change what comes back.
    await store.combos.save(combo.id, [{ productId: coffee.id, quantity: 5000 }]);
    const half = await giveBack(sale, [{ lineId: sale.lines[0]!.id, quantity: 1000, damaged: true }]);
    expect([await stockOf(coffee), await stockOf(bread)]).toEqual([8000, 6000]);
    await giveBack(half);
    expect([await stockOf(coffee), await stockOf(bread)]).toEqual([9000, 8000]);
  });

  it("does not know its cost until every part has one, and sells parts without stock", async () => {
    const free = await store.saveProduct(input({ name: "Servilleta", cost: 0, tracked: false }));
    const combo = await makeCombo([[coffee, 1000], [free, 1000]]);
    expect(combo).toMatchObject({ cost: 0, comboLeft: 10_000 });
    const sale = await sell(combo, 12_000);
    expect(await driver.all(`SELECT cost FROM sale_lines`)).toEqual([{ cost: null }]);
    expect(await stockOf(coffee)).toBe(-2000);
    expect((await store.getProduct(combo.id))!.comboLeft).toBe(0);
    await giveBack(sale, undefined, "cancel");
    expect(await stockOf(coffee)).toBe(10_000);
  });

  it("gives back parts by weight exactly, however they come back", async () => {
    const cheese = await store.saveProduct(input({ name: "Queso", unit: "lb", startStock: 5000 }));
    const combo = await makeCombo([[cheese, 333]]);
    let sale = await sell(combo, 3000);
    expect(await stockOf(cheese)).toBe(5000 - 999);
    for (let n = 0; n < 3; n++) sale = await giveBack(sale, [{ lineId: sale.lines[0]!.id, quantity: 1000, damaged: false }]);
    expect(await stockOf(cheese)).toBe(5000);
  });

  it("never has a stock of its own, or another combo inside", async () => {
    const combo = await makeCombo([[coffee, 1000]]);
    const other = await store.saveProduct(input({ name: "Otro", tracked: false }));
    const reason = (value: string) => ({ reason: value });
    await expect(store.combos.save(other.id, [{ productId: combo.id, quantity: 1000 }])).rejects.toMatchObject(reason("invalid"));
    await expect(store.combos.save(coffee.id, [{ productId: bread.id, quantity: 1000 }])).rejects.toMatchObject(reason("invalid"));
    await expect(store.combos.save(combo.id, [{ productId: combo.id, quantity: 1000 }])).rejects.toMatchObject(reason("invalid"));
    await store.combos.save(combo.id, [{ productId: other.id, quantity: 1000 }]);
    await expect(store.combos.save(other.id, [{ productId: bread.id, quantity: 1000 }])).rejects.toMatchObject({ reason: "in_combo", detail: "Desayuno" });
    await expect(store.deleteProduct(other.id)).rejects.toMatchObject({ reason: "in_combo", detail: "Desayuno" });
    await expect(store.saveProduct(input({ name: "Desayuno" }), combo.id)).rejects.toMatchObject(reason("invalid"));
    await expect(store.stock.set(uuid(), combo.id, 5000)).rejects.toThrow("A combo has no stock");
    await expect(store.bills.savePurchase(uuid(), { supplierId: null, note: "", document: "", at: new Date().toISOString(), dueDay: null, currency: "NIO", payment: null, lines: [{ id: uuid(), productId: combo.id, presentationId: null, quantity: 1000, total: 0, startStock: true }] })).rejects.toMatchObject(reason("invalid"));
    const count = await store.stock.startCount(uuid(), null, true);
    expect((await store.stock.countItems(count.id, { limit: 50 })).map((item) => item.name)).toEqual(["Café", "Otro", "Pan"]);
    expect((await store.listProducts({ limit: 50, stocked: true })).map((one) => one.name)).toEqual(["Café", "Otro", "Pan"]);
    await store.stock.discardCount(count.id);
    // Edited like any other, it is still a combo. Without products it stops being one.
    expect(await store.saveProduct(input({ name: "Desayuno rico", tracked: false, unit: "lb", presentations: [] }), combo.id)).toMatchObject({ comboCount: 1, unit: "unit", name: "Desayuno rico" });
    await store.combos.save(combo.id, []);
    await store.deleteProduct(other.id);
    expect(await store.saveProduct(input({ name: "Desayuno" }), combo.id)).toMatchObject({ comboCount: 0, stock: 10_000 });
  });

  it("does not take a stock from an Excel file", async () => {
    await makeCombo([[coffee, 1000]]);
    const row = { row: 2, name: "Desayuno", code: null, category: null, tax: null, cost: null, price: 2500, unit: null, minStock: null, stock: 7000, badStock: null, problem: null };
    const preview = await store.products.preview([row]);
    expect(preview).toMatchObject({ stockIgnored: 1, problems: [], changed: [{ price: { from: 2000, to: 2500 } }] });
    await store.products.save(uuid(), [row]);
    expect((await store.listProducts({ text: "desayuno", limit: 1 }))[0]).toMatchObject({ price: 2500, stock: null, comboCount: 1 });
  });
});

describe("variants", () => {
  const sizes = { firstName: "Talla", secondName: "Color", first: ["S", "M"], second: ["Rojo", "Azul"], own: ["M", "Rojo"] as const };
  it("are products of their own, and the first one keeps everything it had", async () => {
    const list = uuid();
    await store.prices.saveList({ name: "Mayoreo", percent: 0 }, list);
    const shirt = await store.saveProduct(input({ name: "Camisa", code: "777", minStock: 2000, presentations: [{ id: uuid(), name: "Docena", units: 12_000, price: 9000, code: null }] }), undefined, "data:image/jpeg;base64,AA==");
    await store.prices.saveSpecials(shirt.id, { byQuantity: [{ minQuantity: 3000, price: 1200 }], inLists: [{ listId: list, presentationId: null, price: 1100 }] });
    const group = await store.variants.create(shirt.id, sizes);
    const all = await store.variants.list(group);
    expect(all.map((one) => [one.name, one.variant, one.stock, one.code, one.minStock, one.price])).toEqual([
      ["Camisa · S · Rojo", "S · Rojo", 0, null, 2000, 1500], ["Camisa · S · Azul", "S · Azul", 0, null, 2000, 1500],
      ["Camisa · M · Rojo", "M · Rojo", 10_000, "777", 2000, 1500], ["Camisa · M · Azul", "M · Azul", 0, null, 2000, 1500]]);
    expect(all[2]).toMatchObject({ id: shirt.id, presentationCount: 1 });
    expect(new Set(all.map((one) => one.photoVersion)).size).toBe(1);
    for (const one of all) {
      expect(await store.getPhoto(one.id)).toBe("data:image/jpeg;base64,AA==");
      expect(await store.prices.specials(one.id)).toMatchObject({ byQuantity: [{ minQuantity: 3000, price: 1200 }], inLists: [{ price: 1100 }] });
    }
    expect(await store.variants.add(group, ["m", "L"], ["azul"])).toBe(1);
    expect(await store.variants.add(group, ["L"], ["Azul"])).toBe(0);
    await store.variants.rename(group, "Camiseta");
    expect((await store.variants.list(group)).map((one) => one.name).at(-1)).toBe("Camiseta · L · azul");
    // Saved from its form, the name still belongs to the group.
    expect(await store.saveProduct(input({ name: "Otra cosa", price: 1800, presentations: [] }), shirt.id)).toMatchObject({ name: "Camiseta · M · Rojo", price: 1800, variant: "M · Rojo" });
    await sell((await store.getProduct(shirt.id))!, 1000);
    expect(await stockOf(shirt)).toBe(9000);
  });

  it("are shown once, and found one by one", async () => {
    const shirt = await store.saveProduct(input({ name: "Camisa" }));
    const group = await store.variants.create(shirt.id, sizes);
    const [small] = await store.variants.list(group);
    await store.setPrices([{ productId: small!.id, presentationId: null, price: 1000 }]);
    const names = async (text = "") => (await store.listProducts({ text, limit: 50, grouped: true })).map((one) => one.group?.name ?? one.name);
    expect(await names()).toEqual(["Café", "Camisa", "Pan"]);
    expect(await store.countProducts({ grouped: true })).toBe(3);
    expect(await store.countProducts()).toBe(6);
    const [found] = await store.listProducts({ text: "azul", limit: 5, grouped: true });
    expect(found).toMatchObject({ variant: "S · Azul", group: { id: group, count: 4, minPrice: 1000, maxPrice: 1500, stock: 10_000 } });
    expect((await store.findToSell("camisa"))!.product.group).toMatchObject({ count: 4 });
    await store.variants.add(group, ["XL"], ["Verde"]);
    expect((await store.findToSell("camisa verde"))!.product).toMatchObject({ name: "Camisa · XL · Verde" });
    expect((await store.findToSell("camisa verde"))!.product.group).toBeUndefined();
    // The last one left is an ordinary product again.
    for (const one of (await store.variants.list(group)).slice(1)) await store.deleteProduct(one.id);
    expect((await store.listProducts({ text: "camisa", limit: 5, grouped: true }))[0]!.group).toBeUndefined();
  });

  it("are not made from something that makes no sense", async () => {
    const bad = (change: Partial<Parameters<typeof store.variants.create>[1]>, product = coffee) => expect(store.variants.create(product.id, { ...sizes, ...change })).rejects.toMatchObject({ reason: "invalid" });
    await bad({ own: ["XL", "Rojo"] });
    await bad({ first: [], own: ["", "Rojo"] });
    await bad({ first: ["S", "s", "M"] });
    await bad({ secondName: " " });
    await bad({ first: ["M", "x".repeat(80)] });
    await bad({ first: ["M", ...Array.from({ length: 60 }, (_, n) => String(n))] });
    await bad({}, await makeCombo([[bread, 1000]]));
    const group = await store.variants.create(coffee.id, { ...sizes, second: [], own: ["M", ""] });
    await bad({}, coffee);
    await expect(store.combos.save(coffee.id, [])).rejects.toMatchObject({ reason: "invalid" });
    await expect(store.variants.add(group, ["L"], ["Rojo"])).rejects.toMatchObject({ reason: "invalid" });
  });

  it("gives a code only to what has none", async () => {
    const box = { id: uuid(), name: "Caja", units: 12_000, price: 9000, code: null };
    await store.saveProduct(input({ name: "Pan", code: "555", presentations: [box] }), bread.id);
    await store.giveCodes([{ productId: coffee.id, presentationId: null }, { productId: bread.id, presentationId: null }, { productId: bread.id, presentationId: box.id }]);
    const codes = [(await store.getProduct(coffee.id))!.code!, (await store.presentations(bread.id))[0]!.code!];
    expect(codes.every((code) => /^2\d{12}$/.test(code))).toBe(true);
    expect((await store.getProduct(bread.id))!.code).toBe("555");
    expect((await store.findByCode(codes[1]!))!.presentation!.id).toBe(box.id);
  });
});

describe("dates things expire", () => {
  const receive = (product: Product, quantity: number, expires: string) => store.stock.move(uuid(), { productId: product.id, kind: "received", reason: null, note: "", quantity, expires });
  const dates = async (product: Product) => (await store.expiry.of(product.id)).map((one) => [one.day, one.quantity]);

  it("takes what goes out from the first to expire, and never comes back to life", async () => {
    await receive(coffee, 5000, "2027-01-10");
    await receive(coffee, 4000, "2027-03-01");
    expect(await store.expiry.undated(coffee.id)).toBe(10_000);
    await store.stock.set(uuid(), coffee.id, 7000);
    expect(await dates(coffee)).toEqual([["2027-01-10", 3000], ["2027-03-01", 4000]]);
    await sell(coffee, 4000);
    expect(await dates(coffee)).toEqual([["2027-03-01", 3000]]);
    await store.stock.move(uuid(), { productId: coffee.id, kind: "received", reason: null, note: "", quantity: 20_000 });
    expect(await dates(coffee)).toEqual([["2027-03-01", 3000]]);
    const combo = await makeCombo([[coffee, 11_000]]);
    await sell(combo, 2000);
    expect(await dates(coffee)).toEqual([["2027-03-01", 1000]]);
    // What arrives to cover what was already sold is not there any more.
    await sell(coffee, 5000);
    await receive(coffee, 6000, "2027-05-01");
    expect(await dates(coffee)).toEqual([["2027-05-01", 2000]]);
  });

  it("says what expired, warns about what is next, and takes it out as waste only once", async () => {
    await receive(coffee, 2000, "2026-12-20");
    await receive(coffee, 1000, "2026-12-20");
    await receive(bread, 4000, "2027-01-05");
    expect(await store.expiry.count("2026-12-26", "2027-01-25")).toEqual({ expired: 1, soon: 1 });
    // The day it says, it can still be sold.
    expect(await store.expiry.count("2026-12-20", "2026-12-20")).toEqual({ expired: 0, soon: 1 });
    expect([...await store.expiry.expired([coffee.id, bread.id], "2026-12-26")]).toEqual([[coffee.id, 3000]]);
    const id = uuid();
    await expect(store.expiry.discard(id, coffee.id, "2026-12-20", 2000)).rejects.toMatchObject({ reason: "stock_changed" });
    await store.expiry.discard(id, coffee.id, "2026-12-20", 3000);
    await store.expiry.discard(id, coffee.id, "2026-12-20", 3000);
    expect(await stockOf(coffee)).toBe(10_000);
    expect(await dates(coffee)).toEqual([]);
    expect((await store.stock.history(coffee.id, 1))[0]).toMatchObject({ kind: "waste", reason: "expired", quantity: -3000 });
    await expect(store.expiry.discard(uuid(), coffee.id, "2026-12-20", 3000)).rejects.toMatchObject({ reason: "stock_changed" });
  });

  it("can be written later and corrected, but only for what there is", async () => {
    await store.expiry.add(coffee.id, "2027-02-01", 6000);
    await expect(store.expiry.add(coffee.id, "2027-02-02", 4001)).rejects.toMatchObject({ reason: "too_many" });
    await expect(store.expiry.add(coffee.id, "2027-02-30", 1000)).rejects.toMatchObject({ reason: "invalid" });
    await store.expiry.change(coffee.id, "2027-02-01", { day: "2027-02-03", quantity: 10_000 });
    expect(await dates(coffee)).toEqual([["2027-02-03", 10_000]]);
    await store.expiry.change(coffee.id, "2027-02-03", null);
    expect(await dates(coffee)).toEqual([]);
    expect(await stockOf(coffee)).toBe(10_000);
    const milk = await store.saveProduct(input({ name: "Leche", tracked: false }));
    await expect(store.expiry.add(milk.id, "2027-02-01", 1000)).rejects.toMatchObject({ reason: "not_found" });
    await store.stock.set(uuid(), milk.id, 3000, "", "2027-02-01");
    expect(await dates(milk)).toEqual([["2027-02-01", 3000]]);
  });

  it("goes with its purchase, also when it is cancelled", async () => {
    const id = uuid();
    await store.expiry.add(coffee.id, "2027-09-01", 5000);
    await store.bills.savePurchase(id, { supplierId: null, note: "", document: "", at: new Date().toISOString(), dueDay: null, currency: "NIO", payment: { source: "other", currency: "NIO", amount: 5000 },
      lines: [{ id: uuid(), productId: coffee.id, presentationId: null, quantity: 5000, total: 5000, startStock: false, expires: "2027-02-01" }] });
    expect(await dates(coffee)).toEqual([["2027-02-01", 5000], ["2027-09-01", 5000]]);
    await sell(coffee, 2000);
    await store.bills.cancel(id, false);
    expect(await stockOf(coffee)).toBe(8000);
    expect(await dates(coffee)).toEqual([["2027-09-01", 5000]]);
  });
});

it("asks for permission for each thing", async () => {
  const combo = await makeCombo([[coffee, 1000]]);
  await store.access.enable("Ana", "1234");
  const { id: cashier } = await store.access.saveUser({ name: "Luis", role: "cashier", permissions: [], pin: "2222" });
  const owner = store.access.user!.id;
  store.access.leave();
  await store.access.enter(cashier, "2222");
  const refused = (work: Promise<unknown>, detail: string) => expect(work).rejects.toMatchObject({ reason: "not_allowed", detail });
  await refused(store.combos.save(combo.id, []), "products");
  await refused(store.variants.create(coffee.id, { firstName: "T", secondName: "", first: ["S"], second: [], own: ["S", ""] }), "products");
  await refused(store.giveCodes([]), "products");
  await refused(store.expiry.add(coffee.id, "2027-01-01", 1000), "stock");
  await refused(store.expiry.discard(uuid(), coffee.id, "2027-01-01", 1000), "stock");
  await sell(combo, 1000);
  expect(await stockOf(coffee)).toBe(9000);
  store.access.leave();
  await store.access.enter(owner, "1234");
});

it("keeps everything from the version before", async () => {
  const old = new NodeSqliteDriver(join(folder, "old.db"));
  await migrate(old, MIGRATIONS.slice(0, 10));
  const now = new Date().toISOString();
  await old.batch([{ sql: `INSERT INTO products (id, name, name_search, cost, price, tracked, created_at, updated_at, device_id) VALUES ('a', 'Arroz', 'arroz', 100, 200, 1, ?, ?, 'x')`, params: [now, now] },
    { sql: `INSERT INTO stock_movements (id, product_id, kind, note, quantity, currency, created_at, updated_at, device_id) VALUES ('m', 'a', 'initial', '', 5000, 'NIO', ?, ?, 'x')`, params: [now, now] }]);
  const upgraded = await Store.open(old);
  expect(await upgraded.listProducts({ limit: 5, grouped: true })).toMatchObject([{ name: "Arroz", stock: 5000, cost: 100, comboCount: 0, comboLeft: null, groupId: null, variant: null }]);
  await old.close();
});

it("adds up after many random operations", async () => {
  let seed = 7;
  const random = (max: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed % max; };
  const combo = await makeCombo([[coffee, 1000], [bread, 3000]]);
  const sales: SaleDetail[] = [];
  for (let n = 0; n < 250; n++) {
    const product = [coffee, bread][random(2)]!;
    const what = random(7);
    if (what === 0) await store.stock.move(uuid(), { productId: product.id, kind: "received", reason: null, note: "", quantity: 1000 * (1 + random(9)), expires: random(3) ? `2027-0${1 + random(9)}-1${random(9)}` : null });
    else if (what === 1) await store.stock.set(uuid(), product.id, 1000 * random(20));
    else if (what === 2) { const [first] = await store.expiry.of(product.id); if (first) await store.expiry.discard(uuid(), product.id, first.day, first.quantity); }
    else if (what === 3 && sales.length) {
      const at = random(sales.length);
      const sale = sales[at]!;
      const line = sale.lines[0]!;
      if (line.returned < line.quantity) sales[at] = await giveBack(sale, [{ lineId: line.id, quantity: 1000, damaged: random(3) === 0 }]);
    } else sales.push(await sell(random(2) ? combo : product, 1000 * (1 + random(4))));
    if (n % 25 === 0) await checkRefunds(driver);
  }
}, 30_000);

it("survives a power cut in the middle of a combo", async () => {
  await makeCombo([[coffee, 1000], [bread, 2000]]);
  for (let round = 0; round < 3; round++) {
    await driver.close();
    const child = spawn(process.execPath, [fileURLToPath(new URL("./combo-writer.ts", import.meta.url)), path]);
    let output = "";
    let errors = "";
    child.stderr.on("data", (piece) => { errors += piece; });
    await new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (piece) => { output += piece; if (output.split("\n").length > 12 + round * 7) { child.kill("SIGKILL"); resolve(); } });
      child.on("exit", () => (output ? resolve() : reject(new Error(errors))));
    });
    await new Promise((done) => setTimeout(done, 200));
    driver = new NodeSqliteDriver(path);
    store = await Store.open(driver);
    await checkAll();
    // Whatever was said to be saved is there, with everything it took out.
    for (const id of output.trim().split("\n").slice(0, -1)) {
      expect(await driver.all(`SELECT id FROM sales WHERE id = ?1 UNION ALL SELECT id FROM refunds WHERE id = ?1`, [id])).toHaveLength(1);
    }
    expect(await driver.all(`SELECT l.id FROM sale_lines l WHERE (SELECT COUNT(*) FROM sale_line_parts c JOIN stock_movements m ON m.sale_part_id = c.id WHERE c.sale_line_id = l.id) <> 2`)).toEqual([]);
  }
}, 40_000);
