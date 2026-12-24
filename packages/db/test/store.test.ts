import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BusinessInput, ProductInput } from "@cruzventa/core";
import { migrate, MIGRATIONS, Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

const business: BusinessInput = {
  name: " Pulpería  La Esquina ", phone: "", address: "", baseCurrency: "NIO", secondCurrency: "USD",
  exchangeRate: 36_600_000, numberFormat: "comma-dot", pricesIncludeTax: true, cashRounding: 0,
};
const product = (extra: Partial<ProductInput> = {}): ProductInput => ({
  name: "Azúcar, 1 lb", code: null, categoryId: null, taxId: null, cost: 1350, price: 1700, ...extra,
});

let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  path = join(folder, "test.db");
  driver = new NodeSqliteDriver(path);
  store = await Store.open(driver);
});
afterEach(() => {
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

describe("schema", () => {
  it("can be opened again and keeps the same device", async () => {
    const id = () => driver.all(`SELECT value FROM local_meta WHERE key = 'device_id'`);
    const before = await id();
    await Store.open(driver);
    expect(await id()).toEqual(before);
  });
  it("refuses a database made by a newer version", async () => {
    await driver.batch([{ sql: `UPDATE schema_info SET version = 99` }]);
    await expect(Store.open(driver)).rejects.toMatchObject({ reason: "newer" });
  });
  it("backs up before upgrading, and a failed upgrade changes nothing", async () => {
    const broken = [...MIGRATIONS, [`CREATE TABLE extra (id TEXT)`, `THIS IS NOT SQL`]];
    await expect(migrate(driver, broken)).rejects.toThrow();
    expect(await driver.all(`SELECT version FROM schema_info`)).toEqual([{ version: MIGRATIONS.length }]);
    expect(await driver.all(`SELECT 1 FROM sqlite_master WHERE name = 'extra'`)).toEqual([]);
    const copies = readdirSync(join(folder, "backups"));
    expect(copies).toHaveLength(1);
    const copy = new NodeSqliteDriver(join(folder, "backups", copies[0]!));
    expect(await copy.all(`SELECT version FROM schema_info`)).toEqual([{ version: MIGRATIONS.length }]);
    copy.close();
    await migrate(driver, [...MIGRATIONS, [`CREATE TABLE extra (id TEXT)`]]);
    expect(await driver.all(`SELECT version FROM schema_info`)).toEqual([{ version: MIGRATIONS.length + 1 }]);
  });
  it("does not upgrade when it cannot back up", async () => {
    const noBackup = { all: driver.all.bind(driver), batch: driver.batch.bind(driver) };
    await expect(migrate(noBackup, [...MIGRATIONS, []])).rejects.toMatchObject({ reason: "no_backup" });
  });
});

describe("business", () => {
  it("saves, edits and keeps a single business", async () => {
    expect(await store.getBusiness()).toBeNull();
    const saved = await store.saveBusiness(business);
    expect(saved).toMatchObject({ name: "Pulpería La Esquina", exchangeRate: 36_600_000, pricesIncludeTax: true });
    const edited = await store.saveBusiness({ ...business, secondCurrency: null, pricesIncludeTax: false });
    expect(edited).toMatchObject({ id: saved.id, secondCurrency: null, exchangeRate: null, pricesIncludeTax: false });
    expect(await driver.all(`SELECT COUNT(*) AS n FROM business`)).toEqual([{ n: 1 }]);
  });
  it("changes the main currency with products only when told to keep the numbers", async () => {
    await store.saveBusiness(business);
    const { id } = await store.saveProduct(product());
    const lempira = { ...business, baseCurrency: "HNL" };
    await expect(store.saveBusiness(lempira)).rejects.toMatchObject({ reason: "currency_change" });
    expect((await store.getBusiness())!.baseCurrency).toBe("NIO");
    await store.saveBusiness(lempira, { keepPriceNumbers: true });
    expect((await store.getBusiness())!.baseCurrency).toBe("HNL");
    expect(await store.getProduct(id)).toMatchObject({ cost: 1350, price: 1700 });
  });
  it("keeps the written number when the new currency has other decimals", async () => {
    await store.saveBusiness(business);
    const { id } = await store.saveProduct(product({ cost: 1350, price: 1749 }));
    await store.saveBusiness({ ...business, baseCurrency: "CLP" }, { keepPriceNumbers: true });
    expect(await store.getProduct(id)).toMatchObject({ cost: 14, price: 17 });
    await store.saveBusiness(business, { keepPriceNumbers: true });
    expect(await store.getProduct(id)).toMatchObject({ cost: 1400, price: 1700 });
  });
  it("changes nothing when a price does not fit in the new currency", async () => {
    await store.saveBusiness({ ...business, baseCurrency: "CLP" });
    const { id } = await store.saveProduct(product({ price: 99_999_999_999 }));
    await expect(store.saveBusiness(business, { keepPriceNumbers: true })).rejects.toMatchObject({ reason: "currency_prices_too_big" });
    expect((await store.getBusiness())!.baseCurrency).toBe("CLP");
    expect(await store.getProduct(id)).toMatchObject({ price: 99_999_999_999 });
  });
  it("rejects invalid data", async () => {
    await expect(store.saveBusiness({ ...business, name: " " })).rejects.toMatchObject({ reason: "invalid" });
  });
});

describe("products", () => {
  it("finds by words, without accents, and by code", async () => {
    await store.saveProduct(product({ code: " 7501 " }));
    await store.saveProduct(product({ name: "Arroz 100%", price: 2200 }));
    const names = async (text: string) => (await store.listProducts({ text, limit: 10 })).map((p) => p.name);
    expect(await names("")).toEqual(["Arroz 100%", "Azúcar, 1 lb"]);
    expect(await names("lb AZUC")).toEqual(["Azúcar, 1 lb"]);
    expect(await names("750")).toEqual(["Azúcar, 1 lb"]);
    expect(await names("%")).toEqual(["Arroz 100%"]);
    expect(await names("_")).toEqual([]);
    expect(await names("' OR 1=1 --")).toEqual([]);
  });
  it("does not repeat a code, and frees it when the product is removed", async () => {
    const first = await store.saveProduct(product({ code: "A1" }));
    await expect(store.saveProduct(product({ code: "A1" }))).rejects.toMatchObject({ reason: "code_taken" });
    await store.saveProduct(product({ code: "A1", price: 1800 }), first.id);
    await store.deleteProduct(first.id);
    expect(await store.getProduct(first.id)).toBeNull();
    await expect(store.saveProduct(product(), first.id)).rejects.toMatchObject({ reason: "not_found" });
    await store.saveProduct(product({ code: "A1" }));
    expect(await store.countProducts()).toBe(1);
  });
  it("saves, keeps, replaces and removes the photo", async () => {
    const saved = await store.saveProduct(product(), undefined, "data:one");
    expect(saved.photoVersion).not.toBeNull();
    expect((await store.saveProduct(product(), saved.id)).photoVersion).toBe(saved.photoVersion);
    const replaced = await store.saveProduct(product(), saved.id, "data:two");
    expect(replaced.photoVersion).not.toBe(saved.photoVersion);
    expect(await store.getPhoto(saved.id)).toBe("data:two");
    expect((await store.saveProduct(product(), saved.id, null)).photoVersion).toBeNull();
  });
  it("saves nothing when part of the save fails", async () => {
    await expect(store.saveProduct(product({ categoryId: "missing" }), undefined, "data:x")).rejects.toThrow();
    expect(await store.countProducts()).toBe(0);
    expect(await driver.all(`SELECT * FROM product_photos`)).toEqual([]);
  });
  it("keeps products when their category goes, and protects a tax in use", async () => {
    const categoryId = await store.saveCategory({ name: "Granos", color: "clay" });
    const taxId = await store.saveTax({ name: "IVA", rate: 15000 });
    const saved = await store.saveProduct(product({ categoryId, taxId }));
    expect(await store.countProducts({ categoryId })).toBe(1);
    await store.deleteCategory(categoryId);
    expect(await store.listCategories()).toEqual([]);
    expect((await store.getProduct(saved.id))!.categoryId).toBeNull();
    await expect(store.deleteTax(taxId)).rejects.toMatchObject({ reason: "tax_in_use" });
    await store.deleteProduct(saved.id);
    await store.deleteTax(taxId);
    expect(await store.listTaxes()).toEqual([]);
  });
  it("stays fast with 5,000 products", async () => {
    const now = new Date().toISOString();
    await driver.batch(Array.from({ length: 5000 }, (_, n) => ({
      sql: `INSERT INTO products (id, name, name_search, cost, price, created_at, updated_at, device_id) VALUES (?, ?, ?, 1, 2, ?, ?, 'd')`,
      params: [`p${n}`, `Producto ${n}`, `producto ${n}`, now, now],
    })));
    const start = performance.now();
    expect(await store.listProducts({ text: "producto 499", limit: 60 })).toHaveLength(15);
    expect(await store.listProducts({ limit: 60, offset: 4900 })).toHaveLength(60);
    expect(await store.countProducts()).toBe(5000);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("power cut", () => {
  it("never leaves half a save and never loses a confirmed one", async () => {
    driver.close();
    for (let round = 0; round < 4; round++) {
      const child = spawn(process.execPath, [fileURLToPath(new URL("./writer.ts", import.meta.url)), path]);
      let output = "";
      child.stdout.on("data", (chunk) => (output += chunk));
      await new Promise<void>((resolve) => child.stdout.once("data", () => setTimeout(resolve, 60 + round * 45)));
      const closed = new Promise((resolve) => child.once("close", resolve));
      child.kill("SIGKILL");
      await closed;
      const confirmed = Number(output.trimEnd().split("\n").at(-1));
      const check = new NodeSqliteDriver(path);
      expect(await check.all(`PRAGMA integrity_check`)).toEqual([{ integrity_check: "ok" }]);
      const count = async (side: string) =>
        (await check.all<{ n: number }>(`SELECT COUNT(*) AS n FROM local_meta WHERE key LIKE '${side}-%'`))[0]!.n;
      expect(await count("left")).toBe(await count("right"));
      expect(await count("left")).toBeGreaterThanOrEqual(confirmed + 1);
      await check.batch([{ sql: `DELETE FROM local_meta WHERE key LIKE '%-%'` }]);
      check.close();
    }
  });
});
