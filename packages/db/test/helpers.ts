import type { BusinessInput } from "@cruzventa/core";
import { expect } from "vitest";
import type { SqlDriver } from "../src/index.ts";

export const business: BusinessInput = {
  name: "Pulpería", phone: "", address: "", baseCurrency: "NIO", secondCurrency: "USD",
  exchangeRate: 36_600_000, numberFormat: "comma-dot", pricesIncludeTax: true, cashRounding: 0,
};

/** Everything that must be true of the drawer, at any moment. */
export async function checkDrawer(db: SqlDriver) {
  expect(await db.all(`PRAGMA integrity_check`)).toEqual([{ integrity_check: "ok" }]);
  expect(await db.all(`PRAGMA foreign_key_check`)).toEqual([]);
  expect(await db.all(`SELECT id FROM sales WHERE shift_id IS NULL`)).toEqual([]);
  // The sum of both sides of the books, worked out without the view the program uses.
  expect(await db.all(`SELECT c.shift_id, c.currency FROM shift_counts c WHERE c.expected <>
    (SELECT COALESCE(SUM(CASE kind WHEN 'out' THEN -amount ELSE amount END), 0) FROM cash_movements m WHERE m.shift_id = c.shift_id AND m.currency = c.currency)
    + (SELECT COALESCE(SUM(CASE p.kind WHEN 'change' THEN -p.amount ELSE p.amount END), 0) FROM payments p, sales s
        WHERE s.id = p.sale_id AND s.shift_id = c.shift_id AND p.currency = c.currency)`)).toEqual([]);
  expect(await db.all(`SELECT c.shift_id FROM shift_counts c WHERE c.counted <> c.other
    + (SELECT COALESCE(SUM(value * quantity), 0) FROM shift_count_pieces p WHERE p.shift_id = c.shift_id AND p.currency = c.currency)`)).toEqual([]);
  // A shift is counted if and only if it is closed, and only one can be open.
  expect(await db.all(`SELECT id FROM shifts s WHERE (SELECT COUNT(*) FROM shift_counts c WHERE c.shift_id = s.id) = 0
    AND EXISTS (SELECT 1 FROM shift_closings c WHERE c.shift_id = s.id)`)).toEqual([]);
  expect(await db.all(`SELECT shift_id FROM shift_counts WHERE shift_id NOT IN (SELECT shift_id FROM shift_closings)`)).toEqual([]);
  expect((await db.all(`SELECT id FROM shifts WHERE id NOT IN (SELECT shift_id FROM shift_closings)`)).length).toBeLessThan(2);
  expect(await db.all(`SELECT exchange_id FROM cash_movements WHERE exchange_id IS NOT NULL GROUP BY exchange_id HAVING COUNT(*) <> 2`)).toEqual([]);
}
