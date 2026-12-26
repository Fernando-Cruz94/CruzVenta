import { isDay, isStockAmount, type Unit } from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { expiryRow, marks, moveStock, saveOnce, settleExpiry, stockOf } from "./rows.ts";

/** What is left of a product with the same date. */
export interface Expiring {
  productId: string;
  name: string;
  unit: Unit;
  day: string;
  quantity: number;
}

const LEFT = `SELECT e.product_id AS productId, p.name, p.unit, e.day, SUM(e.remaining) AS quantity FROM expiry_dates e JOIN products p ON p.id = e.product_id AND p.deleted_at IS NULL AND p.tracked = 1
  WHERE e.remaining > 0`;

/**
 * Dates written on what came in. They are not the stock: that is still the sum of its movements.
 * What goes out is taken from the first one to expire, and there is never more with a date than what there is.
 */
export class Expiry {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly access: Access;

  constructor(driver: SqlDriver, deviceId: string, access: Access) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
  }

  /** Up to that day, the first to expire first. */
  until(day: string): Promise<Expiring[]> {
    return this.driver.all<Expiring>(`${LEFT} AND e.day <= ? GROUP BY e.product_id, e.day ORDER BY e.day, p.name_search, p.id`, [day]);
  }

  of(productId: string): Promise<Expiring[]> {
    return this.driver.all<Expiring>(`${LEFT} AND e.product_id = ? GROUP BY e.day ORDER BY e.day`, [productId]);
  }

  /** How many products have something expired, and how many something that expires up to `soon`. */
  async count(today: string, soon: string): Promise<{ expired: number; soon: number }> {
    const rows = await this.until(soon);
    const products = (list: Expiring[]) => new Set(list.map((row) => row.productId)).size;
    return { expired: products(rows.filter((row) => row.day < today)), soon: products(rows.filter((row) => row.day >= today)) };
  }

  /** How much of each of those products expired before that day. */
  async expired(productIds: readonly string[], today: string): Promise<Map<string, number>> {
    if (!productIds.length) return new Map();
    const rows = await this.driver.all<Expiring>(`${LEFT} AND e.day < ? AND e.product_id IN (${marks(productIds)}) GROUP BY e.product_id`, [today, ...productIds]);
    return new Map(rows.map((row) => [row.productId, row.quantity]));
  }

  /** How much there is without a date. */
  async undated(productId: string): Promise<number> {
    const [row] = await this.driver.all<{ free: number }>(`SELECT ${stockOf("p.id")} - (SELECT COALESCE(SUM(remaining), 0) FROM expiry_dates e WHERE e.product_id = p.id) AS free
      FROM products p WHERE p.id = ? AND p.tracked = 1 AND p.deleted_at IS NULL`, [productId]);
    if (!row) throw new StoreError("not_found");
    return Math.max(0, row.free);
  }

  /** Writes the date of something that is already in the shop. */
  async add(productId: string, day: string, quantity: number): Promise<void> {
    const by = this.access.need("stock");
    await this.check(day, quantity, await this.undated(productId));
    const now = new Date().toISOString();
    await this.driver.batch([expiryRow({ productId, day, quantity }, now, this.deviceId), settleExpiry(productId), await this.log(productId, by, now)]);
  }

  /** Corrects a date or how much there is with it. Null forgets it. The stock stays the same. */
  async change(productId: string, day: string, next: { day: string; quantity: number } | null): Promise<void> {
    const by = this.access.need("stock");
    const old = (await this.of(productId)).find((row) => row.day === day);
    if (!old) throw new StoreError("not_found");
    if (next) await this.check(next.day, next.quantity, (await this.undated(productId)) + old.quantity);
    const now = new Date().toISOString();
    await this.driver.batch([
      this.forget(productId, day, now),
      ...(next ? [expiryRow({ productId, ...next }, now, this.deviceId), settleExpiry(productId)] : []),
      await this.log(productId, by, now),
    ]);
  }

  /** Takes out of the stock what is left with that date, as waste. The same id never does it twice. */
  async discard(id: string, productId: string, day: string, expected: number): Promise<void> {
    const by = this.access.need("stock");
    await saveOnce(this.driver, `SELECT 1 FROM stock_movements WHERE id = ?`, id, async () => {
      const old = (await this.of(productId)).find((row) => row.day === day);
      if (old?.quantity !== expected) throw new StoreError("stock_changed");
      const now = new Date().toISOString();
      return [
        this.forget(productId, day, now),
        moveStock({ productId, kind: "waste", reason: "expired", quantity: { sql: "-?", params: [expected] } }, id, now, this.deviceId),
        this.access.log("stock", id, { name: old.name, unit: old.unit, move: "waste", quantity: expected }, by, now),
      ];
    });
  }

  private async check(day: string, quantity: number, room: number): Promise<void> {
    if (!isDay(day) || !isStockAmount(quantity) || !quantity) throw new StoreError("invalid");
    if (quantity > room) throw new StoreError("too_many");
  }
  private forget(productId: string, day: string, now: string): Statement {
    return { sql: `UPDATE expiry_dates SET remaining = 0, updated_at = ?, device_id = ? WHERE product_id = ? AND day = ? AND remaining > 0`, params: [now, this.deviceId, productId, day] };
  }
  private async log(productId: string, by: string | null, now: string): Promise<Statement> {
    const [product] = await this.driver.all<{ name: string }>(`SELECT name FROM products WHERE id = ?`, [productId]);
    return this.access.log("expiry_changed", productId, { name: product!.name }, by, now);
  }
}
