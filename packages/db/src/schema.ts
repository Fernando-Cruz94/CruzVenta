import type { SqlDriver, Statement } from "./driver.ts";

const audit = `created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, device_id TEXT NOT NULL`;

const stamps = `created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL`;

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
  [
    `ALTER TABLE business ADD COLUMN cash_rounding INTEGER NOT NULL DEFAULT 0 CHECK (cash_rounding >= 0)`,
    // Catalog lines keep only the product, so an open sale always shows its current price.
    `CREATE TABLE open_sales (id TEXT PRIMARY KEY, slot INTEGER NOT NULL, ${stamps})`,
    `CREATE TABLE open_sale_lines (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES open_sales (id), position INTEGER NOT NULL,
      product_id TEXT REFERENCES products (id), name TEXT, price INTEGER CHECK (price > 0), tax_id TEXT REFERENCES taxes (id),
      quantity INTEGER NOT NULL CHECK (quantity > 0), ${stamps},
      CHECK (product_id IS NOT NULL OR (name IS NOT NULL AND price IS NOT NULL)))`,
    `CREATE INDEX open_sale_lines_sale ON open_sale_lines (sale_id, position)`,
    // rounding = received - change - total, all in the main currency of that moment.
    `CREATE TABLE sales (
      id TEXT PRIMARY KEY, number INTEGER NOT NULL, base_currency TEXT NOT NULL, second_currency TEXT, exchange_rate INTEGER,
      prices_include_tax INTEGER NOT NULL CHECK (prices_include_tax IN (0, 1)),
      total INTEGER NOT NULL CHECK (total >= 0), tax INTEGER NOT NULL CHECK (tax >= 0), rounding INTEGER NOT NULL, ${stamps},
      UNIQUE (device_id, number))`,
    `CREATE INDEX sales_newest ON sales (created_at, number)`,
    `CREATE TABLE sale_lines (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales (id), position INTEGER NOT NULL,
      product_id TEXT REFERENCES products (id), name TEXT NOT NULL, price INTEGER NOT NULL CHECK (price >= 0), cost INTEGER,
      quantity INTEGER NOT NULL CHECK (quantity > 0), tax_name TEXT, tax_rate INTEGER NOT NULL,
      tax INTEGER NOT NULL CHECK (tax >= 0), total INTEGER NOT NULL CHECK (total >= 0), ${stamps})`,
    `CREATE INDEX sale_lines_sale ON sale_lines (sale_id, position)`,
    // The drawer holds, per currency, what was received minus the change.
    `CREATE TABLE payments (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales (id), kind TEXT NOT NULL CHECK (kind IN ('received', 'change')),
      method TEXT NOT NULL, currency TEXT NOT NULL, exchange_rate INTEGER NOT NULL CHECK (exchange_rate > 0),
      amount INTEGER NOT NULL CHECK (amount >= 0), base_amount INTEGER NOT NULL CHECK (base_amount >= 0), ${stamps})`,
    `CREATE INDEX payments_sale ON payments (sale_id)`,
    `CREATE TRIGGER open_sales_not_finished BEFORE INSERT ON open_sales WHEN EXISTS (SELECT 1 FROM sales WHERE id = NEW.id)
      BEGIN SELECT RAISE(ABORT, 'This sale is already finished'); END`,
    ...["sales", "sale_lines", "payments"].flatMap((table) => ["UPDATE", "DELETE"].map((action) =>
      `CREATE TRIGGER ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table}
        BEGIN SELECT RAISE(ABORT, 'A finished sale cannot change'); END`)),
  ],
  [
    // A shift is open until it has a closing. Nothing here is ever changed or removed.
    `CREATE TABLE shifts (id TEXT PRIMARY KEY, number INTEGER NOT NULL, ${stamps}, UNIQUE (device_id, number))`,
    `CREATE INDEX shifts_newest ON shifts (created_at, number)`,
    `CREATE TABLE shift_closings (shift_id TEXT PRIMARY KEY REFERENCES shifts (id), note TEXT NOT NULL, ${stamps})`,
    `CREATE TABLE cash_movements (
      id TEXT PRIMARY KEY, shift_id TEXT NOT NULL REFERENCES shifts (id), kind TEXT NOT NULL CHECK (kind IN ('opening', 'in', 'out')),
      reason TEXT NOT NULL, note TEXT NOT NULL, exchange_id TEXT, currency TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0 OR (amount = 0 AND kind = 'opening')), ${stamps})`,
    `CREATE INDEX cash_movements_shift ON cash_movements (shift_id)`,
    `CREATE TABLE shift_counts (
      shift_id TEXT NOT NULL REFERENCES shifts (id), currency TEXT NOT NULL, expected INTEGER NOT NULL,
      counted INTEGER NOT NULL CHECK (counted >= 0), other INTEGER NOT NULL CHECK (other >= 0), ${stamps}, PRIMARY KEY (shift_id, currency))`,
    `CREATE TABLE shift_count_pieces (
      shift_id TEXT NOT NULL, currency TEXT NOT NULL, value INTEGER NOT NULL CHECK (value > 0), quantity INTEGER NOT NULL CHECK (quantity > 0),
      ${stamps}, PRIMARY KEY (shift_id, currency, value), FOREIGN KEY (shift_id, currency) REFERENCES shift_counts (shift_id, currency))`,
    // Empty only in sales made before shifts existed.
    `ALTER TABLE sales ADD COLUMN shift_id TEXT REFERENCES shifts (id)`,
    `CREATE INDEX sales_shift ON sales (shift_id)`,
    // Every coin that went in or out of the drawer, with its sign.
    `CREATE VIEW drawer AS
      SELECT shift_id, kind, currency, CASE kind WHEN 'out' THEN -amount ELSE amount END AS amount FROM cash_movements
      UNION ALL
      SELECT s.shift_id, 'sale', p.currency, CASE p.kind WHEN 'received' THEN p.amount ELSE -p.amount END
        FROM sales s JOIN payments p ON p.sale_id = s.id WHERE p.method = 'cash' AND s.shift_id IS NOT NULL`,
    `CREATE TRIGGER shifts_one_open BEFORE INSERT ON shifts
      WHEN EXISTS (SELECT 1 FROM shifts s WHERE s.device_id = NEW.device_id AND NOT EXISTS (SELECT 1 FROM shift_closings c WHERE c.shift_id = s.id))
      BEGIN SELECT RAISE(ABORT, 'A shift is already open'); END`,
    ...["sales", "cash_movements", "shift_counts", "shift_count_pieces"].map((table) => `CREATE TRIGGER ${table}_open_shift BEFORE INSERT ON ${table}
      WHEN NEW.shift_id IS NULL OR EXISTS (SELECT 1 FROM shift_closings WHERE shift_id = NEW.shift_id)
      BEGIN SELECT RAISE(ABORT, 'There is no open shift'); END`),
    `CREATE TRIGGER shift_closings_counted BEFORE INSERT ON shift_closings
      WHEN EXISTS (SELECT 1 FROM drawer d WHERE d.shift_id = NEW.shift_id
        AND NOT EXISTS (SELECT 1 FROM shift_counts c WHERE c.shift_id = d.shift_id AND c.currency = d.currency))
      BEGIN SELECT RAISE(ABORT, 'A currency was not counted'); END`,
    ...["shifts", "shift_closings", "cash_movements", "shift_counts", "shift_count_pieces"].flatMap((table) => ["UPDATE", "DELETE"].map((action) =>
      `CREATE TRIGGER ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table}
        BEGIN SELECT RAISE(ABORT, 'Cash records cannot change'); END`)),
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
