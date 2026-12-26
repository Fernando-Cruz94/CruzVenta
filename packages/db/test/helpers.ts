import type { BusinessInput } from "@cruzventa/core";
import { expect } from "vitest";
import { realProfit, type SqlDriver, type Store } from "../src/index.ts";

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
        WHERE s.id = p.sale_id AND p.method = 'cash' AND p.order_payment_id IS NULL AND s.shift_id = c.shift_id AND p.currency = c.currency)
    + (SELECT COALESCE(SUM(CASE kind WHEN 'back' THEN -amount ELSE amount END), 0) FROM order_payments o WHERE o.method = 'cash' AND o.shift_id = c.shift_id AND o.currency = c.currency)
    - (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.shift_id = c.shift_id AND r.currency = c.currency)`)).toEqual([]);
  expect(await db.all(`SELECT c.shift_id FROM shift_counts c WHERE c.counted <> c.other
    + (SELECT COALESCE(SUM(value * quantity), 0) FROM shift_count_pieces p WHERE p.shift_id = c.shift_id AND p.currency = c.currency)`)).toEqual([]);
  // A shift is counted if and only if it is closed, and only one can be open.
  expect(await db.all(`SELECT id FROM shifts s WHERE (SELECT COUNT(*) FROM shift_counts c WHERE c.shift_id = s.id) = 0
    AND EXISTS (SELECT 1 FROM shift_closings c WHERE c.shift_id = s.id)`)).toEqual([]);
  expect(await db.all(`SELECT shift_id FROM shift_counts WHERE shift_id NOT IN (SELECT shift_id FROM shift_closings)`)).toEqual([]);
  expect((await db.all(`SELECT id FROM shifts WHERE id NOT IN (SELECT shift_id FROM shift_closings)`)).length).toBeLessThan(2);
  expect(await db.all(`SELECT exchange_id FROM cash_movements WHERE exchange_id IS NOT NULL GROUP BY exchange_id HAVING COUNT(*) <> 2`)).toEqual([]);
}

/** Everything that must be true of the cancellations and returns, at any moment. */
export async function checkRefunds(db: SqlDriver) {
  // Each one is the sum of its lines, and never gives back more than what was charged.
  expect(await db.all(`SELECT id FROM refunds r WHERE total <> (SELECT COALESCE(SUM(total), 0) FROM refund_lines l WHERE l.refund_id = r.id)
    OR tax <> (SELECT COALESCE(SUM(tax), 0) FROM refund_lines l WHERE l.refund_id = r.id)`)).toEqual([]);
  expect(await db.all(`SELECT s.id FROM sales s WHERE s.total < (SELECT COALESCE(SUM(total), 0) FROM refunds r WHERE r.sale_id = s.id)`)).toEqual([]);
  // A line that came back whole gave back exactly its price, and a cancelled sale came back whole.
  expect(await db.all(`SELECT l.id FROM sale_lines l JOIN refund_lines r ON r.sale_line_id = l.id GROUP BY l.id
    HAVING SUM(r.quantity) > l.quantity OR (SUM(r.quantity) = l.quantity AND (SUM(r.total) <> l.total OR SUM(r.tax) <> l.tax))`)).toEqual([]);
  expect(await db.all(`SELECT l.id FROM sale_lines l JOIN refunds r ON r.sale_id = l.sale_id AND r.kind = 'cancel'
    WHERE l.quantity <> (SELECT COALESCE(SUM(quantity), 0) FROM refund_lines i WHERE i.sale_line_id = l.id)`)).toEqual([]);
  expect(await db.all(`SELECT sale_id FROM refunds WHERE kind = 'cancel' GROUP BY sale_id HAVING COUNT(*) > 1`)).toEqual([]);
  // The products went back to the stock, except the damaged ones.
  expect(await db.all(`SELECT i.id FROM refund_lines i JOIN sale_lines l ON l.id = i.sale_line_id JOIN stock_movements m ON m.refund_line_id = i.id
    WHERE NOT EXISTS (SELECT 1 FROM sale_line_parts c WHERE c.sale_line_id = l.id) GROUP BY i.id HAVING SUM(m.quantity) * l.quantity <> CASE i.damaged WHEN 1 THEN 0 ELSE i.quantity * l.stock_quantity END`)).toEqual([]);
  // A combo took out each thing it is made of, and what came back whole gave back exactly that.
  expect(await db.all(`SELECT c.id FROM sale_line_parts c JOIN stock_movements m ON m.sale_part_id = c.id WHERE m.quantity <> -c.quantity OR m.product_id <> c.product_id OR m.kind <> 'combo'`)).toEqual([]);
  expect(await db.all(`SELECT c.id FROM sale_line_parts c JOIN sale_lines l ON l.id = c.sale_line_id JOIN stock_movements o ON o.sale_part_id = c.id
    WHERE l.quantity = (SELECT SUM(i.quantity) FROM refund_lines i WHERE i.sale_line_id = l.id)
      AND c.quantity <> (SELECT SUM(m.quantity) FROM refund_lines i JOIN stock_movements m ON m.refund_line_id = i.id AND m.kind = 'refund' AND m.product_id = c.product_id WHERE i.sale_line_id = l.id)`)).toEqual([]);
  // There is never more with a date than what there is.
  expect(await db.all(`SELECT e.product_id FROM expiry_dates e JOIN products p ON p.id = e.product_id AND p.tracked = 1 GROUP BY e.product_id
    HAVING SUM(e.remaining) > MAX(0, (SELECT COALESCE(SUM(m.quantity), 0) FROM stock_movements m WHERE m.product_id = e.product_id))`)).toEqual([]);
  // Nothing happens without leaving a line in the log.
  for (const [table, kinds, subject] of [["sales", "'sale'", "id"], ["refunds", "'cancel', 'return'", "sale_id"]]) {
    expect(await db.all(`SELECT id FROM ${table} t WHERE NOT EXISTS (SELECT 1 FROM activity a WHERE a.subject_id = t.${subject} AND a.created_at = t.created_at AND a.kind IN (${kinds}))`)).toEqual([]);
  }
  // What the promotions took off is written one by one, and it is part of the discount.
  expect(await db.all(`SELECT id FROM sales s WHERE promoted > discount OR promoted <> (SELECT COALESCE(SUM(amount), 0) FROM sale_promotions p WHERE p.sale_id = s.id)`)).toEqual([]);
  expect(await db.all(`SELECT l.id FROM sale_lines l JOIN sale_promotions p ON p.sale_line_id = l.id WHERE p.amount > l.discount OR p.sale_id <> l.sale_id`)).toEqual([]);
  expect(await db.all(`SELECT s.id FROM sales s JOIN sale_lines l ON l.sale_id = s.id GROUP BY s.id
    HAVING s.total <> SUM(l.total) OR s.tax <> SUM(l.tax) OR s.discount <> SUM(l.discount)`)).toEqual([]);
}

/** The report, the shifts and the list of sales must tell the same story. */
export async function checkReports(db: SqlDriver, store: Store) {
  const marks = ["2000-01-01T00:00:00.000Z", "2100-01-01T00:00:00.000Z"];
  const report = await store.reports.sales({ marks, currency: "NIO" });
  const one = async (sql: string) => (await db.all<{ value: number }>(sql))[0]!.value;
  expect(report.total).toBe(report.charged - report.refunded);
  expect(report.total).toBe(await one(`SELECT COALESCE((SELECT SUM(total) FROM sales), 0) - COALESCE((SELECT SUM(total) FROM refunds), 0) AS value`));
  for (const rows of [report.parts, report.products, report.categories, report.people, report.customers]) {
    for (const key of ["total", "tax", "unknown"] as const) expect(rows.reduce((sum, row) => sum + row[key], 0)).toBe(report[key]);
    expect(rows.reduce((sum, row) => sum + (row.profit ?? 0), 0)).toBe(report.profit ?? 0);
  }
  expect(report.methods.reduce((sum, method) => sum + method.amount, 0)).toBe(report.total + report.rounding);
  // Each sale balances by itself, however it was paid, and nothing went back to a card beyond what it paid.
  expect(await db.all(`SELECT id FROM sales s WHERE total + rounding <> (SELECT SUM(CASE kind WHEN 'received' THEN base_amount ELSE -base_amount END) FROM payments WHERE sale_id = s.id)`)).toEqual([]);
  expect(await db.all(`SELECT sale_id FROM refunds r WHERE back_method IS NOT NULL GROUP BY sale_id, back_method, back_currency
    HAVING SUM(back_amount) > (SELECT SUM(amount) FROM payments p WHERE p.sale_id = r.sale_id AND p.method = r.back_method AND p.currency = r.back_currency)`)).toEqual([]);
}

/** Everything that must be true of purchases, expenses and debts, at any moment. */
export async function checkBills(db: SqlDriver, store: Store) {
  expect(await db.all(`PRAGMA integrity_check`)).toEqual([{ integrity_check: "ok" }]);
  expect(await db.all(`PRAGMA foreign_key_check`)).toEqual([]);
  // A purchase is the sum of its lines, and nothing is paid twice.
  expect(await db.all(`SELECT id FROM bills b WHERE kind = 'purchase' AND total <> (SELECT COALESCE(SUM(total), 0) FROM purchase_lines l WHERE l.bill_id = b.id)`)).toEqual([]);
  const live = `NOT EXISTS (SELECT 1 FROM bill_payment_voids v WHERE v.payment_id = p.id)`;
  expect(await db.all(`SELECT b.id FROM bills b WHERE total < (SELECT COALESCE(SUM(settled), 0) FROM bill_payments p WHERE p.bill_id = b.id AND ${live})`)).toEqual([]);
  expect(await db.all(`SELECT c.bill_id FROM bill_cancellations c JOIN bill_payments p ON p.bill_id = c.bill_id WHERE ${live}`)).toEqual([]);
  // What came out of the drawer for a bill is what its payment says, and the other way around.
  expect(await db.all(`SELECT p.id FROM bill_payments p LEFT JOIN cash_movements m ON m.id = p.movement_id
    WHERE (p.source = 'drawer') <> (m.id IS NOT NULL) OR (m.id IS NOT NULL AND (m.kind <> 'out' OR m.amount <> p.amount OR m.currency <> p.currency))`)).toEqual([]);
  expect(await db.all(`SELECT v.payment_id FROM bill_payment_voids v JOIN bill_payments p ON p.id = v.payment_id JOIN cash_movements m ON m.id = v.movement_id
    WHERE m.kind <> 'in' OR m.amount <> p.amount OR m.currency <> p.currency OR p.source <> 'drawer'`)).toEqual([]);
  expect(await db.all(`SELECT id FROM cash_movements m WHERE (reason = 'expense' AND NOT EXISTS (SELECT 1 FROM bill_payments p WHERE p.movement_id = m.id))
    OR (reason = 'undo' AND NOT EXISTS (SELECT 1 FROM bill_payment_voids v WHERE v.movement_id = m.id))`)).toEqual([]);
  // Goods came in once, and went out again if the purchase was cancelled.
  expect(await db.all(`SELECT l.id FROM purchase_lines l JOIN stock_movements m ON m.purchase_line_id = l.id GROUP BY l.id
    HAVING SUM(m.quantity) <> CASE WHEN EXISTS (SELECT 1 FROM bill_cancellations c WHERE c.bill_id = l.bill_id) THEN 0 ELSE l.stock_quantity END`)).toEqual([]);
  expect(await db.all(`SELECT id FROM bills b WHERE created_at <> at AND NOT EXISTS (SELECT 1 FROM activity a WHERE a.subject_id = b.id AND a.created_at = b.created_at AND a.kind = b.kind)`)).toEqual([]);
  // The list, the total owed and the report tell the same story.
  const owed = await store.bills.owed("2026-12-26");
  const list = await store.bills.list({ limit: -1 });
  for (const { currency, amount } of owed.totals) expect(list.filter((bill) => bill.currency === currency).reduce((sum, bill) => sum + bill.owed, 0)).toBe(amount);
  const report = await store.reports.sales({ marks: ["2000-01-01T00:00:00.000Z", "2100-01-01T00:00:00.000Z"], currency: "NIO" });
  const spent = list.filter((bill) => bill.kind === "expense" && !bill.cancelled && bill.baseCurrency === "NIO").reduce((sum, bill) => sum + bill.baseTotal, 0);
  expect(report.expenses.reduce((sum, one) => sum + one.amount, 0)).toBe(spent);
  if (report.profit !== null) expect(realProfit(report)).toBe(report.profit - spent - report.waste - report.house);
}

/** Everything that must be true of quotes, orders, layaways and points, at any moment. */
export async function checkOrders(db: SqlDriver) {
  expect(await db.all(`SELECT o.id FROM orders o JOIN order_lines l ON l.order_id = o.id GROUP BY o.id HAVING o.total <> SUM(l.total) OR o.tax <> SUM(l.tax) OR o.discount <> SUM(l.discount)`)).toEqual([]);
  expect(await db.all(`SELECT id FROM orders o WHERE promoted <> (SELECT COALESCE(SUM(amount), 0) FROM order_promotions p WHERE p.order_id = o.id)`)).toEqual([]);
  // Delivered means sold, once and for the same money. Anything else was not sold.
  expect(await db.all(`SELECT o.id FROM orders o LEFT JOIN sales s ON s.id = o.id WHERE (o.state = 'done') <> (s.id IS NOT NULL) OR s.total <> o.total OR s.tax <> o.tax OR s.discount <> o.discount`)).toEqual([]);
  // The money received is still there, went back exactly as it came, or is in the sale: only one of the three.
  expect(await db.all(`SELECT p.id FROM order_payments p JOIN orders o ON o.id = p.order_id WHERE p.kind = 'in'
    AND (SELECT COUNT(*) FROM order_payments b WHERE b.back_of = p.id) + (SELECT COUNT(*) FROM payments s WHERE s.order_payment_id = p.id AND s.sale_id = o.id AND s.kind = 'received'
      AND s.method = p.method AND s.currency = p.currency AND s.amount = p.amount AND s.base_amount = p.base_amount AND s.exchange_rate = p.exchange_rate) <> (o.state <> 'open')
    AND NOT (o.state = 'open' AND (SELECT COUNT(*) FROM order_payments b WHERE b.back_of = p.id) = 1)`)).toEqual([]);
  expect(await db.all(`SELECT id FROM orders WHERE kind = 'quote' AND id IN (SELECT order_id FROM order_payments)`)).toEqual([]);
  // Products are kept aside only while it is open.
  expect(await db.all(`SELECT r.order_id FROM reservations r JOIN orders o ON o.id = r.order_id WHERE o.state <> 'open' OR o.kind = 'quote'`)).toEqual([]);
  expect(await db.all(`SELECT o.id FROM orders o WHERE o.state = 'open' AND o.kind <> 'quote' AND EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.product_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.order_id = o.id)`)).toEqual([]);
  // Points used are the ones of the sale, and nothing takes back more than what it gave.
  expect(await db.all(`SELECT s.id FROM sales s WHERE s.points <> -(SELECT COALESCE(SUM(points), 0) FROM point_movements p WHERE p.sale_id = s.id AND p.kind = 'used') OR s.points_off > s.discount`)).toEqual([]);
  expect(await db.all(`SELECT sale_id FROM point_movements WHERE sale_id IS NOT NULL GROUP BY sale_id HAVING SUM(IIF(kind IN ('earned', 'lost'), points, 0)) < 0 OR SUM(IIF(kind IN ('used', 'back'), points, 0)) > 0`)).toEqual([]);
}
