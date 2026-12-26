import type { StockKind } from "@cruzventa/core";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";

/** The open shift of a device. Its only parameter is the device. */
export const OPEN_SHIFT = `SELECT s.id FROM shifts s WHERE s.device_id = ? AND NOT EXISTS (SELECT 1 FROM shift_closings c WHERE c.shift_id = s.id)`;

export function insertRow(table: string, values: Record<string, SqlValue>, now: string, deviceId: string): Statement {
  const row = { ...values, created_at: now, updated_at: now, device_id: deviceId };
  const names = Object.keys(row);
  return { sql: `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`, params: Object.values(row) };
}

export const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/** The stock of a product: always the sum of its movements. `product` is a column or a placeholder. */
export const stockOf = (product: string) => `(SELECT COALESCE(SUM(m.quantity), 0) FROM stock_movements m WHERE m.product_id = ${product})`;

interface StockMove {
  productId: string;
  kind: StockKind;
  /** An expression over the product `p`. A movement of zero is not saved, unless it is the first one. */
  quantity: Statement;
  reason?: string | null;
  note?: string;
  saleLineId?: string;
  countId?: string;
  refundLineId?: string;
  purchaseLineId?: string;
}

/** Writes a movement of a tracked product, and nothing for the others. A first movement is only for untracked ones. */
export function moveStock(move: StockMove, id: string, now: string, deviceId: string): Statement {
  const initial = move.kind === "initial";
  return {
    sql: `INSERT INTO stock_movements (id, product_id, kind, reason, note, quantity, cost, currency, sale_line_id, count_id, refund_line_id, purchase_line_id, created_at, updated_at, device_id)
      SELECT ?, id, ?, ?, ?, moved, cost, currency, ?, ?, ?, ?, ?, ?, ? FROM (
        SELECT p.id, ${move.quantity.sql} AS moved, NULLIF(p.cost, 0) AS cost, (SELECT base_currency FROM business WHERE deleted_at IS NULL LIMIT 1) AS currency
        FROM products p WHERE p.id = ? AND p.tracked = ${initial ? 0 : 1})${initial ? "" : " WHERE moved <> 0"}`,
    params: [id, move.kind, move.reason ?? null, move.note ?? "", move.saleLineId ?? null, move.countId ?? null, move.refundLineId ?? null, move.purchaseLineId ?? null, now, now, deviceId,
      ...(move.quantity.params ?? []), move.productId],
  };
}

export const startTracking = (productId: string, now: string, deviceId: string): Statement => ({
  sql: `UPDATE products SET tracked = 1, updated_at = ?, device_id = ? WHERE id = ? AND tracked = 0`, params: [now, deviceId, productId],
});

/** Its number was just written by hand, so an unfinished count would apply the same difference twice: it has to be counted again. */
export const forgetCounted = (productId: string, onlyUntracked: boolean): Statement => ({
  sql: `DELETE FROM stock_count_items WHERE product_id = ? AND count_id IN (SELECT id FROM stock_counts WHERE finished_at IS NULL)${
    onlyUntracked ? " AND EXISTS (SELECT 1 FROM products p WHERE p.id = product_id AND p.tracked = 0)" : ""}`,
  params: [productId],
});

/** Saves only if it was not saved already, even when the first answer was lost. `find` has the id as its only parameter. */
export async function saveOnce(driver: SqlDriver, find: string, id: string, build: () => Promise<Statement[]>): Promise<void> {
  if ((await driver.all(find, [id])).length) return;
  const statements = await build();
  try {
    await driver.batch(statements);
  } catch (error) {
    if (!(await driver.all(find, [id])).length) throw error;
  }
}
