import type { SqlDriver, Statement } from "./driver.ts";

const audit = `created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, device_id TEXT NOT NULL`;

/** Append only. A released migration must never be edited. */
export const MIGRATIONS: readonly (readonly string[])[] = [
  [
    `CREATE TABLE local_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `CREATE TABLE business (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL,
      base_currency TEXT NOT NULL, second_currency TEXT, exchange_rate INTEGER,
      number_format TEXT NOT NULL, prices_include_tax INTEGER NOT NULL CHECK (prices_include_tax IN (0, 1)),
      ${audit},
      CHECK (second_currency IS NULL OR (exchange_rate IS NOT NULL AND exchange_rate > 0)))`,
    `CREATE TABLE taxes (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, rate INTEGER NOT NULL CHECK (rate BETWEEN 0 AND 100000), ${audit})`,
    `CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, ${audit})`,
    `CREATE TABLE products (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, name_search TEXT NOT NULL, code TEXT,
      category_id TEXT REFERENCES categories (id), tax_id TEXT REFERENCES taxes (id),
      cost INTEGER NOT NULL CHECK (cost >= 0), price INTEGER NOT NULL CHECK (price >= 0), ${audit})`,
    `CREATE UNIQUE INDEX products_code ON products (code) WHERE code IS NOT NULL AND deleted_at IS NULL`,
    `CREATE INDEX products_name ON products (name_search, id) WHERE deleted_at IS NULL`,
    `CREATE TABLE product_photos (
      product_id TEXT PRIMARY KEY REFERENCES products (id), data TEXT NOT NULL, version TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL)`,
  ],
];

export class SchemaError extends Error {
  readonly reason: "newer" | "no_backup";
  constructor(reason: "newer" | "no_backup") {
    super(`Cannot open the database: ${reason}`);
    this.reason = reason;
  }
}

async function currentVersion(driver: SqlDriver): Promise<number> {
  const table = await driver.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_info'`);
  if (!table.length) return 0;
  const rows = await driver.all<{ version: number }>(`SELECT version FROM schema_info`);
  return rows[0]?.version ?? 0;
}

/** Upgrades one version at a time; each step is atomic, so a power cut never leaves half a schema. */
export async function migrate(driver: SqlDriver, migrations: typeof MIGRATIONS = MIGRATIONS): Promise<void> {
  let version = await currentVersion(driver);
  if (version > migrations.length) throw new SchemaError("newer");
  if (version > 0 && version < migrations.length) {
    if (!driver.backup) throw new SchemaError("no_backup");
    await driver.backup(`before-v${migrations.length}-from-v${version}`);
  }
  for (; version < migrations.length; version++) {
    const steps: Statement[] = migrations[version]!.map((sql) => ({ sql }));
    if (version === 0) {
      steps.unshift({ sql: `CREATE TABLE schema_info (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL)` });
      steps.push({ sql: `INSERT INTO schema_info (id, version) VALUES (1, 1)` });
    } else {
      steps.push({ sql: `UPDATE schema_info SET version = ? WHERE id = 1`, params: [version + 1] });
    }
    await driver.batch(steps);
  }
}
