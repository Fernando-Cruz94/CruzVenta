import { inCash } from "@cruzventa/core";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backupLabel, migrate, MIGRATIONS, oldBackups, parseBackup, Store } from "../src/index.ts";
import { NodeBackups } from "../src/node-backups.ts";
import { NodeSqliteDriver } from "../src/node.ts";
import { business } from "./helpers.ts";

const worker = new URL("../src/backup-worker.ts", import.meta.url);
let folder: string;
let path: string;
let driver: NodeSqliteDriver;
let store: Store;
let backups: NodeBackups;
const photo = `data:image/jpeg;base64,${"A".repeat(50_000)}`;

const sell = async () => {
  const id = crypto.randomUUID();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: crypto.randomUUID(), productId: null, name: "x", price: 100, taxId: null, quantity: 1000 }] });
  return store.sales.complete(id, inCash({ currency: "NIO", received: 100, changeCurrency: "NIO" }), 100);
};
const reopen = async () => { driver = new NodeSqliteDriver(path); store = await Store.open(driver); };
const dump = async (db: NodeSqliteDriver) => {
  const tables = await db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`);
  return Object.fromEntries(await Promise.all(tables.map(async ({ name }) => [name, await db.all(`SELECT * FROM ${name}`)])));
};

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "cruzventa-"));
  path = join(folder, "data", "cruzventa.db");
  await reopen();
  backups = new NodeBackups(path, worker);
  await store.saveBusiness(business);
  await store.cash.open(crypto.randomUUID(), [{ currency: "NIO", amount: 5 }]);
  await store.saveProduct({ name: "Arroz", code: null, categoryId: null, taxId: null, cost: 1, price: 2 }, undefined, photo);
  await sell();
});
afterEach(() => {
  try { driver.close(); } catch { /* already closed by the test */ }
  rmSync(folder, { recursive: true, force: true });
});

describe("copies", () => {
  it("bring everything back on another device", async () => {
    await store.setPreference("backup_at", "2026-12-23T10:00:00.000Z");
    const before = await dump(driver);
    const file = join(folder, "Copia de la tienda.cruzventa");
    await backups.export(file);
    expect(readdirSync(join(folder, "data", "backups"))).toEqual([]);

    const otherPath = join(folder, "other", "cruzventa.db");
    const other = new NodeBackups(otherPath, worker);
    expect(await other.prepare({ path: file })).toMatchObject({
      status: "ready", summary: { businessName: "Pulpería", at: "2026-12-23T10:00:00.000Z", products: 1, sales: 1 } });
    other.replace({ healthy: true });
    const restored = new NodeSqliteDriver(otherPath);
    expect(await dump(restored)).toEqual(before);
    const opened = await Store.open(restored);
    expect(await opened.getPhoto((await opened.listProducts({ limit: 1 }))[0]!.id)).toBe(photo);
    restored.close();
  });
  it("are made while selling goes on", async () => {
    const copy = backups.create("daily");
    for (let n = 0; n < 30; n++) await sell();
    await copy;
    expect(await store.sales.count()).toBe(31);
    expect(backups.list()).toMatchObject([{ reason: "daily" }]);
    expect(await backups.prepare({ name: backups.list()[0]!.name })).toMatchObject({ status: "ready" });
  });
  it("say so when they cannot be made, and leave nothing behind", async () => {
    await expect(backups.export(join(folder, "missing", "copy.cruzventa"))).rejects.toThrow();
    expect(readdirSync(join(folder, "data", "backups"))).toEqual([]);
  });
});

describe("going back to a copy", () => {
  it("keeps what was there before", async () => {
    await backups.create("shift");
    await sell();
    expect(await backups.prepare({ name: backups.list()[0]!.name })).toMatchObject({ status: "ready", summary: { sales: 1 } });
    expect(await store.sales.count()).toBe(2);
    driver.close();
    backups.replace({ healthy: true });
    await reopen();
    expect(await store.sales.count()).toBe(1);
    const kept = backups.list().find((file) => file.reason === "restore")!;
    expect(await backups.prepare({ name: kept.name })).toMatchObject({ status: "ready", summary: { sales: 2 } });
  });
  it("refuses other files, damaged copies and newer versions, and changes nothing", async () => {
    const good = join(folder, "good.cruzventa");
    await backups.export(good);
    const text = join(folder, "photo.jpg");
    writeFileSync(text, "not a copy");
    const empty = join(folder, "empty.cruzventa");
    writeFileSync(empty, "");
    const cut = join(folder, "cut.cruzventa");
    copyFileSync(good, cut);
    truncateSync(cut, Math.floor(readFileSync(good).length / 2));
    const broken = join(folder, "broken.cruzventa");
    const bytes = readFileSync(good);
    bytes.fill(0x55, 4096 * 3, 4096 * 5);
    writeFileSync(broken, bytes);
    const newer = join(folder, "newer.cruzventa");
    copyFileSync(good, newer);
    const change = new NodeSqliteDriver(newer);
    await change.batch([{ sql: `UPDATE schema_info SET version = 99` }]);
    change.close();
    const foreign = new NodeSqliteDriver(join(folder, "foreign.db"));
    await foreign.batch([{ sql: `CREATE TABLE things (id)` }]);
    foreign.close();
    for (const name of [text, empty, cut, broken, join(folder, "foreign.db")]) expect(await backups.prepare({ path: name }), name).toEqual({ status: "invalid" });
    expect(await backups.prepare({ path: newer })).toEqual({ status: "newer" });
    expect(await backups.prepare({ name: "../../good.cruzventa" })).toEqual({ status: "invalid" });
    expect(() => backups.replace({ healthy: true })).toThrow(/no copy ready/);
    expect(await store.sales.count()).toBe(1);
  });
  it("brings a copy of an older version up to date", async () => {
    const file = join(folder, "old.cruzventa");
    const old = new NodeSqliteDriver(file);
    await migrate(old, MIGRATIONS.slice(0, 2));
    await old.batch([
      { sql: `INSERT INTO local_meta VALUES ('device_id', 'd')` },
      { sql: `INSERT INTO business VALUES ('b', 'Vieja', '', '', 'NIO', NULL, NULL, 'comma-dot', 1, 'x', 'x', NULL, 'd', 0)` }]);
    old.close();
    expect(await backups.prepare({ path: file })).toMatchObject({ status: "ready", summary: { businessName: "Vieja", at: null } });
    driver.close();
    backups.replace({ healthy: true });
    await reopen();
    expect(await store.cash.current()).toBeNull();
  });
  it("works when the current data is damaged, and keeps the damaged file", async () => {
    await backups.create("daily");
    driver.close();
    writeFileSync(path, "damaged");
    expect(() => new NodeSqliteDriver(path)).toThrow();
    expect(await backups.prepare({ name: backups.list()[0]!.name })).toMatchObject({ status: "ready" });
    backups.replace({ healthy: false });
    await reopen();
    expect(await store.sales.count()).toBe(1);
    const kept = backups.list().find((file) => file.reason === "restore")!;
    expect(readFileSync(join(folder, "data", "backups", kept.name), "utf8")).toBe("damaged");
  });
  it("does not touch the data while it is still open", async () => {
    await backups.create("daily");
    await backups.prepare({ name: backups.list()[0]!.name });
    expect(existsSync(`${path}-wal`)).toBe(true);
    expect(() => backups.replace({ healthy: true })).toThrow(/still in use/);
    expect(await store.sales.count()).toBe(1);
  });
});

describe("which copies stay", () => {
  it("reads both platforms' names, and nothing else", () => {
    const at = new Date("2026-12-23T18:30:05.123Z");
    expect(parseBackup(`${backupLabel("shift", at)}SQLite.db`, 9)).toEqual({ name: "cruzventa-shift-2026-12-23T18-30-05-123ZSQLite.db", reason: "shift", at: at.toISOString(), size: 9 });
    expect(parseBackup(`${backupLabel("before-v3-from-v2", at)}.db`, 9)).toMatchObject({ reason: "upgrade" });
    for (const name of ["cruzventaSQLite.db", "cruzventa.db", `../${backupLabel("daily", at)}.db`, `${backupLabel("other", at)}.db`]) expect(parseBackup(name, 1)).toBeNull();
  });
  it("keeps 7 days, 5 weeks and the last 3 before a big change", () => {
    const files = Array.from({ length: 120 }, (_, n) => parseBackup(`${backupLabel(n % 2 ? "shift" : "daily", new Date(2026, 11, 23 - Math.floor(n / 2), n % 2 ? 9 : 18))}.db`, 1)!);
    const changes = Array.from({ length: 6 }, (_, n) => parseBackup(`${backupLabel("before-restore", new Date(2026, 0, n + 1))}.db`, 1)!);
    const removed = new Set(oldBackups([...files, ...changes]));
    const kept = files.filter((file) => !removed.has(file.name));
    expect(kept.slice(0, 7)).toEqual(files.filter((_, n) => n < 14 && n % 2 === 0));
    expect(kept.length).toBeGreaterThanOrEqual(10);
    expect(kept.length).toBeLessThanOrEqual(12);
    expect(changes.filter((file) => !removed.has(file.name))).toEqual(changes.slice(3));
  });
});
