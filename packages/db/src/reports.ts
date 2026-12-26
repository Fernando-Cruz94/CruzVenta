import type { Method, Minor, Unit } from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver } from "./driver.ts";

/** What was sold in one part of a report. Everything that came back is already taken off. */
export interface Sold {
  /** What customers paid for it, tax included. */
  total: Minor;
  tax: Minor;
  /** Without tax and minus the cost. Null when no cost was written down. */
  profit: Minor | null;
  /** The part of the total, without tax, that is not in the profit because its cost is unknown. */
  unknown: Minor;
}
export interface SoldProduct extends Sold {
  /** Null for what was charged without being in the catalog. */
  id: string | null;
  name: string | null;
  categoryId: string | null;
  unit: Unit;
  quantity: number;
}
export interface SalesReport extends Sold {
  count: number;
  cancelled: number;
  /** Before taking off what came back. */
  charged: Minor;
  refunded: Minor;
  /** What cash rounding added or took away. The methods add up to total + rounding. */
  rounding: Minor;
  /** One for each stretch between two marks. */
  parts: Sold[];
  /** From the most sold to the least. */
  products: SoldProduct[];
  categories: Array<Sold & { id: string | null }>;
  methods: Array<{ method: Method; amount: Minor }>;
  /** Who charged it. Null when the PIN was off. */
  people: Array<Sold & { name: string | null }>;
  /** Who bought it. Null for the sales without a customer. */
  customers: Array<Sold & { id: string | null; name: string | null }>;
  /** What else took money from the profit. */
  expenses: Array<{ category: string; amount: Minor }>;
  /** At cost: what was damaged or lost, and what the house used. */
  waste: Minor;
  house: Minor;
  /** How many of those losses have no cost written down. */
  lossesUnknown: number;
  /** Main currencies used in that time: normally one. */
  currencies: string[];
}
export interface ReportQuery {
  /** Moments that divide the time, in order. The first and the last are its limits. */
  marks: string[];
  currency: string;
}
export interface TodaySummary {
  count: number;
  /** Null for who cannot see it. */
  sold: Sold | null;
}

/**
 * Every line sold and, with the opposite sign, every line that came back. What comes back counts on the day it came back,
 * like in the drawer. Costs are rounded line by line, so the parts of a report always add up to its total.
 */
const RETURNS = `WITH returns AS (
  SELECT sale, at, product, total, tax, moved, damaged, (cost * (before + quantity) + 500) / 1000 - (cost * before + 500) / 1000 AS spent FROM (
    SELECT r.sale_id AS sale, r.created_at AS at, l.product_id AS product, i.total, i.tax, i.quantity, i.damaged, l.cost,
        i.quantity * COALESCE(l.stock_quantity, l.quantity) / l.quantity AS moved,
        (SELECT COALESCE(SUM(o.quantity), 0) FROM refund_lines o WHERE o.sale_line_id = i.sale_line_id AND o.rowid < i.rowid) AS before
      FROM refunds r JOIN sales s ON s.id = r.sale_id JOIN refund_lines i ON i.refund_id = r.id JOIN sale_lines l ON l.id = i.sale_line_id
      WHERE r.created_at >= ?1 AND r.created_at < ?2 AND s.base_currency = ?3))`;
const LINES = `${RETURNS}, lines AS (
  SELECT s.id AS sale, s.created_at AS at, l.product_id AS product, l.total, l.tax, COALESCE(l.stock_quantity, l.quantity) AS quantity,
      (l.cost * l.quantity + 500) / 1000 AS spent
    FROM sales s JOIN sale_lines l ON l.sale_id = s.id WHERE s.created_at >= ?1 AND s.created_at < ?2 AND s.base_currency = ?3
  UNION ALL
  SELECT sale, at, product, -total, -tax, -moved, -spent FROM returns)`;
const SUMS = `SUM(total) AS total, SUM(tax) AS tax, SUM(total - tax - spent) AS profit, SUM(CASE WHEN spent IS NULL THEN total - tax ELSE 0 END) AS unknown`;

/** What is left after everything. Null when the cost of what was sold is not known. */
export function realProfit({ profit, unknown, expenses, waste, house }: Pick<SalesReport, "profit" | "unknown" | "expenses" | "waste" | "house">): Minor | null {
  if (profit === null && unknown !== 0) return null;
  return (profit ?? 0) - expenses.reduce((all, one) => all + one.amount, 0) - waste - house;
}

const NOTHING: Sold = { total: 0, tax: 0, profit: null, unknown: 0 };
const add = (a: Sold, b: Sold): Sold => ({
  total: a.total + b.total, tax: a.tax + b.tax, unknown: a.unknown + b.unknown,
  profit: a.profit === null ? b.profit : a.profit + (b.profit ?? 0),
});
const sum = (rows: readonly Sold[]): Sold => rows.reduce(add, NOTHING);

/** What was sold and what it left. Only for who may see profits, because the drawer is counted without knowing what should be there. */
export class Reports {
  private readonly driver: SqlDriver;
  private readonly access: Access;

  constructor(driver: SqlDriver, access: Access) {
    this.driver = driver;
    this.access = access;
  }

  async today(from: string, to: string, currency: string): Promise<TodaySummary> {
    this.access.needUser();
    const allowed = this.access.can("costs");
    const [[count], sold] = await Promise.all([
      this.driver.all<{ count: number }>(`SELECT COUNT(*) AS count FROM sales WHERE created_at >= ? AND created_at < ?`, [from, to]),
      allowed ? this.driver.all<Sold & { total: number | null }>(`${LINES} SELECT ${SUMS} FROM lines`, [from, to, currency]) : [],
    ]);
    return { count: count!.count, sold: !allowed ? null : sold[0]?.total == null ? NOTHING : sold[0] };
  }

  async sales({ marks, currency }: ReportQuery): Promise<SalesReport> {
    this.access.need("costs");
    const span = [marks[0]!, marks.at(-1)!];
    const params = [...span, currency];
    // Any time zone starts its day at a multiple of ten minutes, and most of them on the hour.
    const width = marks.every((mark) => /T\d\d:00:00/.test(mark)) ? 13 : 15;
    const [products, times, people, customers, [counts], methods, currencies, expenses, [losses], [broken]] = await Promise.all([
      this.driver.all<SoldProduct>(`${LINES} SELECT p.id, p.name, c.id AS categoryId, COALESCE(p.unit, 'unit') AS unit, SUM(quantity) AS quantity, ${SUMS}
        FROM lines l LEFT JOIN products p ON p.id = l.product LEFT JOIN categories c ON c.id = p.category_id AND c.deleted_at IS NULL GROUP BY l.product ORDER BY 6 DESC, p.name_search`, params),
      this.driver.all<Sold & { time: string }>(`${LINES} SELECT substr(at, 1, ${width}) AS time, ${SUMS} FROM lines GROUP BY 1`, params),
      this.driver.all<Sold & { name: string | null }>(`${LINES} SELECT u.name, ${SUMS} FROM lines
        LEFT JOIN activity a ON a.subject_id = lines.sale AND a.kind = 'sale' LEFT JOIN users u ON u.id = a.user_id GROUP BY u.id ORDER BY 2 DESC`, params),
      this.driver.all<Sold & { id: string | null; name: string | null }>(`${LINES} SELECT c.id, c.name, ${SUMS} FROM (SELECT l.*, (SELECT b.customer_id FROM sales b WHERE b.id = l.sale) AS customer FROM lines l)
        LEFT JOIN customers c ON c.id = customer GROUP BY c.id ORDER BY 3 DESC, c.name_search`, params),
      this.driver.all<{ count: number; charged: number; cancelled: number; refunded: number }>(
        `SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS charged,
          (SELECT COUNT(*) FROM refunds r JOIN sales s ON s.id = r.sale_id WHERE r.kind = 'cancel' AND r.created_at >= ?1 AND r.created_at < ?2 AND s.base_currency = ?3) AS cancelled,
          (SELECT COALESCE(SUM(r.total), 0) FROM refunds r JOIN sales s ON s.id = r.sale_id WHERE r.created_at >= ?1 AND r.created_at < ?2 AND s.base_currency = ?3) AS refunded
          FROM sales WHERE created_at >= ?1 AND created_at < ?2 AND base_currency = ?3`, params),
      this.driver.all<{ method: Method; amount: number }>(
        `SELECT method, SUM(amount) AS amount FROM (
          SELECT p.method, CASE p.kind WHEN 'received' THEN p.base_amount ELSE -p.base_amount END AS amount FROM sales s JOIN payments p ON p.sale_id = s.id
            WHERE s.created_at >= ?1 AND s.created_at < ?2 AND s.base_currency = ?3
          UNION ALL SELECT r.method, -r.base_amount FROM refunds r JOIN sales s ON s.id = r.sale_id WHERE r.created_at >= ?1 AND r.created_at < ?2 AND s.base_currency = ?3 AND r.amount > 0
          UNION ALL SELECT r.back_method, -r.back_base FROM refunds r JOIN sales s ON s.id = r.sale_id WHERE r.created_at >= ?1 AND r.created_at < ?2 AND s.base_currency = ?3 AND r.back_method IS NOT NULL)
          GROUP BY method ORDER BY 2 DESC`, params),
      this.driver.all<{ currency: string }>(`SELECT base_currency AS currency FROM sales WHERE created_at >= ? AND created_at < ?
        UNION SELECT s.base_currency FROM refunds r JOIN sales s ON s.id = r.sale_id WHERE r.created_at >= ? AND r.created_at < ?
        UNION SELECT base_currency FROM bills WHERE kind = 'expense' AND at >= ? AND at < ? ORDER BY 1`, [...span, ...span, ...span]),
      this.driver.all<{ category: string; amount: number }>(`SELECT category, SUM(base_total) AS amount FROM bills
        WHERE kind = 'expense' AND at >= ? AND at < ? AND base_currency = ? AND id NOT IN (SELECT bill_id FROM bill_cancellations) GROUP BY category ORDER BY 2 DESC`, params),
      this.driver.all<{ waste: number; house: number; unknown: number }>(
        `SELECT COALESCE(SUM(IIF(kind = 'waste', lost, 0)), 0) AS waste, COALESCE(SUM(IIF(kind = 'house', lost, 0)), 0) AS house, COUNT(*) - COUNT(lost) AS unknown FROM (
          SELECT kind, (cost * -quantity + 500) / 1000 AS lost FROM stock_movements
            WHERE created_at >= ? AND created_at < ? AND currency = ? AND kind <> 'sale' AND kind IN ('waste', 'house') AND refund_line_id IS NULL)`, params),
      // What came back damaged was taken off the cost of what was sold, so it is a loss of the same size.
      this.driver.all<{ lost: number; unknown: number }>(`${RETURNS} SELECT COALESCE(SUM(spent), 0) AS lost, COUNT(*) - COUNT(spent) AS unknown FROM returns WHERE damaged = 1`, params),
    ]);
    const total = sum(products);
    const parts = marks.slice(1).map((): Sold => NOTHING);
    for (const { time, ...sold } of times) {
      const at = `${time}${width === 13 ? ":00" : "0"}:00.000Z`;
      const n = Math.max(0, marks.findLastIndex((mark) => mark <= at));
      parts[n] = add(parts[n]!, sold);
    }
    const categories = [...new Set(products.map((product) => product.categoryId))].map((id) => ({ id, ...sum(products.filter((product) => product.categoryId === id)) }));
    return {
      ...total, ...counts!, expenses, waste: losses!.waste + broken!.lost, house: losses!.house, lossesUnknown: losses!.unknown + broken!.unknown, parts, products, people, customers, methods, currencies: currencies.map((row) => row.currency),
      categories: categories.sort((a, b) => b.total - a.total),
      rounding: methods.reduce((all, one) => all + one.amount, 0) - total.total,
    };
  }
}
