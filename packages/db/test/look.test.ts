import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BRAND_COLORS, inCash, MODULES, type CategoryInput } from "@cruzventa/core";
import { migrate, MIGRATIONS, Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business } from "./helpers.ts";

let folder: string;
let driver: NodeSqliteDriver;
let store: Store;
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  driver = new NodeSqliteDriver(join(folder, "test.db"));
  store = await Store.open(driver);
});
afterEach(() => { driver.close(); rmSync(folder, { recursive: true, force: true }); });

const logo = `data:image/jpeg;base64,${"A".repeat(2000)}`;
const start = {
  taxes: [{ name: "IVA", rate: 15_000 }], modulesOff: ["customers", "excel"] as const,
  categories: [{ name: "Bebidas", color: "clay" }, { name: "Lácteos", color: "blue" }, { name: "Aseo", color: "teal" }] satisfies CategoryInput[],
};

describe("a new business", () => {
  it("is born with its template, in order", async () => {
    expect(await store.saveBusiness(business, { start })).toMatchObject({ color: "navy", modulesOff: ["customers", "excel"] });
    expect((await store.listCategories()).map((one) => one.name)).toEqual(["Bebidas", "Lácteos", "Aseo"]);
    expect(await store.listTaxes()).toMatchObject([{ name: "IVA", rate: 15_000 }]);
  });
  it("starts with everything on and nothing added without one", async () => {
    expect(await store.saveBusiness(business)).toMatchObject({ color: "navy", modulesOff: [] });
    expect(await store.listCategories()).toEqual([]);
    expect(await store.listTaxes()).toEqual([]);
  });
  it("saves nothing when part of the template is wrong or fails", async () => {
    await expect(store.saveBusiness(business, { start: { ...start, categories: [{ name: "", color: "clay" }] } })).rejects.toMatchObject({ reason: "invalid" });
    await driver.batch([{ sql: `CREATE TRIGGER fail BEFORE INSERT ON categories WHEN NEW.name = 'Aseo' BEGIN SELECT RAISE(ABORT, 'no'); END` }]);
    await expect(store.saveBusiness(business, { start })).rejects.toThrow();
    expect(await store.getBusiness()).toBeNull();
    expect(await store.listTaxes()).toEqual([]);
  });
  it("uses a template only once", async () => {
    await store.saveBusiness(business, { start });
    await store.saveBusiness({ ...business, phone: "1" }, { start });
    expect(await store.listCategories()).toHaveLength(3);
  });
});

describe("the look", () => {
  beforeEach(async () => void (await store.saveBusiness(business)));
  it("changes only what is said, and survives saving the rest", async () => {
    await store.saveLook({ logo, color: "wine" });
    await store.saveLook({ modulesOff: ["stock", "stock", "cards"] });
    expect(await store.saveBusiness({ ...business, phone: "123" })).toMatchObject({ phone: "123", color: "wine", modulesOff: ["stock", "cards"] });
    expect(await store.getLogo()).toBe(logo);
    await store.saveLook({ logo: null });
    expect(await store.getLogo()).toBeNull();
    expect(await store.getBusiness()).toMatchObject({ color: "wine" });
    expect(Object.keys((await store.getBusiness())!)).not.toContain("logo");
  });
  it("accepts every color and part, and refuses the rest", async () => {
    for (const color of BRAND_COLORS) expect(await store.saveLook({ color })).toMatchObject({ color });
    expect(await store.saveLook({ modulesOff: MODULES })).toMatchObject({ modulesOff: MODULES });
    for (const bad of [{ color: "pink" as "navy" }, { modulesOff: ["sales" as "stock"] }, { logo: "https://example.com/a.png" }, { logo: `data:image/png;base64,${"A".repeat(500_000)}` }]) {
      await expect(store.saveLook(bad)).rejects.toMatchObject({ reason: "invalid" });
    }
  });
  it("leaves out what a newer version wrote", async () => {
    await driver.batch([{ sql: `UPDATE business SET color = 'gold', modules_off = 'stock branches'` }]);
    expect(await store.getBusiness()).toMatchObject({ color: "navy", modulesOff: ["stock"] });
  });
  it("needs the owner", async () => {
    await store.access.enable("Ana", "1111");
    await store.access.saveUser({ name: "Luis", role: "cashier", permissions: [], pin: "2222" });
    await store.access.enter((await store.access.users()).find((one) => one.name === "Luis")!.id, "2222");
    await expect(store.saveLook({ color: "wine" })).rejects.toMatchObject({ reason: "not_allowed" });
    await store.access.approve("settings", "1111");
    expect(await store.saveLook({ color: "wine" })).toMatchObject({ color: "wine" });
  });
});

it("hiding the stock never stops it: sales still take from it", async () => {
  await store.saveBusiness(business);
  await store.cash.open("t", [{ currency: "NIO", amount: 0 }, { currency: "USD", amount: 0 }]);
  const beans = await store.saveProduct({ name: "Frijol", code: null, categoryId: null, taxId: null, cost: 100, price: 200, tracked: true, startStock: 5000 });
  await store.saveLook({ modulesOff: MODULES });
  const id = crypto.randomUUID();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: crypto.randomUUID(), productId: beans.id, name: "", price: 0, taxId: null, quantity: 2000 }] });
  await store.sales.complete(id, inCash({ currency: "NIO", received: 400, changeCurrency: "NIO" }), 400);
  expect((await store.listProducts({ limit: 1 }))[0]).toMatchObject({ stock: 3000 });
});

it("comes from the version before with everything on", async () => {
  const old = new NodeSqliteDriver(join(folder, "old.db"));
  await migrate(old, MIGRATIONS.slice(0, 8));
  await old.batch([{
    sql: `INSERT INTO business (name, phone, address, base_currency, second_currency, exchange_rate, number_format, prices_include_tax, cash_rounding, ticket_message, id, created_at, updated_at, device_id)
      VALUES ('Vieja', '', '', 'NIO', NULL, NULL, 'comma-dot', 1, 0, 'Gracias', 'b', 'x', 'x', 'd')`,
  }]);
  const next = await Store.open(old);
  expect(await next.getBusiness()).toMatchObject({ name: "Vieja", ticketMessage: "Gracias", color: "navy", modulesOff: [] });
  expect(await next.getLogo()).toBeNull();
  old.close();
});
