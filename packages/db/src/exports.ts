import type { BillKind, Method, Minor, OtherMethod, Source, Unit } from "@cruzventa/core";
import { doneBy, type Access } from "./access.ts";
import type { SqlDriver } from "./driver.ts";
import { costOf, stockOf } from "./rows.ts";

export const EXPORTS = ["sales", "bills", "products", "customers"] as const;
export type ExportKind = (typeof EXPORTS)[number];

export interface SalesExport {
  sales: Array<{
    number: number; at: string; by: string | null; customer: string | null; note: string; currency: string; total: Minor; tax: Minor; discount: Minor; rounding: Minor;
    /** What was received in each way minus the change, in the main currency. */
    cash: Minor; card: Minor; transfer: Minor; secondCurrency: string | null; exchangeRate: number | null; refunded: Minor; cancelled: number;
  }>;
  lines: Array<{
    number: number; at: string; name: string; presentation: string | null; quantity: number; price: Minor; discount: Minor; tax: Minor; total: Minor;
    /** Of the whole line. Null when it is not known. */
    cost: Minor | null; currency: string;
  }>;
  payments: Array<{ number: number; at: string; kind: "received" | "change"; method: Method; currency: string; amount: Minor; exchangeRate: number; base: Minor; baseCurrency: string; reference: string }>;
  /** By the day they were made, also of older sales. */
  refunds: Array<{
    number: number; at: string; kind: "cancel" | "return"; reason: string; note: string; by: string | null; total: Minor; tax: Minor; baseCurrency: string;
    amount: Minor; currency: string; backMethod: OtherMethod | null; backAmount: Minor; backCurrency: string | null;
  }>;
}
export interface BillsExport {
  bills: Array<{
    at: string; kind: BillKind; supplier: string | null; category: string | null; note: string; document: string; dueDay: string | null; currency: string; total: Minor;
    exchangeRate: number; baseCurrency: string; baseTotal: Minor; owed: Minor; cancelled: number;
  }>;
  lines: Array<{ at: string; supplier: string | null; document: string; name: string; presentation: string | null; quantity: number; total: Minor; currency: string; cancelled: number }>;
  payments: Array<{ at: string; kind: BillKind; supplier: string | null; note: string; document: string; source: Source; currency: string; amount: Minor; undone: number }>;
}
export interface ProductsExport {
  products: Array<{ name: string; code: string | null; category: string | null; price: Minor; cost: Minor; tax: string | null; unit: Unit; stock: number | null; minStock: number | null }>;
  presentations: Array<{ product: string; name: string; units: number; price: Minor; code: string | null }>;
}
export interface CustomerExport {
  name: string; phone: string; notes: string; count: number; total: Minor; lastAt: string | null;
}

const within = (column: string) => `${column} >= ? AND ${column} < ?`;

/** Everything the business has, ready to be written in a file. Only for an owner: it has costs and the phones of people. */
export class Exports {
  private readonly driver: SqlDriver;
  private readonly access: Access;

  constructor(driver: SqlDriver, access: Access) {
    this.driver = driver;
    this.access = access;
  }

  /** Writes down that somebody took the data out. */
  async log(what: ExportKind): Promise<void> {
    await this.driver.batch([this.access.log("export", null, { what }, this.access.need("excel"))]);
  }

  async sales(from: string, to: string): Promise<SalesExport> {
    this.access.need("excel");
    const span = [from, to];
    const paid = (method: Method) => `(SELECT COALESCE(SUM(CASE p.kind WHEN 'received' THEN p.base_amount ELSE -p.base_amount END), 0) FROM payments p WHERE p.sale_id = s.id AND p.method = '${method}')`;
    const [sales, lines, payments, refunds] = await Promise.all([
      this.driver.all<SalesExport["sales"][number]>(`SELECT s.number, s.created_at AS at, ${doneBy("s.id", "'sale'")} AS by, c.name AS customer, s.note, s.base_currency AS currency, s.total, s.tax, s.discount, s.rounding,
        ${paid("cash")} AS cash, ${paid("card")} AS card, ${paid("transfer")} AS transfer, s.second_currency AS secondCurrency, s.exchange_rate AS exchangeRate,
        (SELECT COALESCE(SUM(r.total), 0) FROM refunds r WHERE r.sale_id = s.id) AS refunded, EXISTS (SELECT 1 FROM refunds r WHERE r.sale_id = s.id AND r.kind = 'cancel') AS cancelled
        FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE ${within("s.created_at")} ORDER BY s.created_at, s.number`, span),
      this.driver.all<SalesExport["lines"][number]>(`SELECT s.number, s.created_at AS at, l.name, l.presentation_name AS presentation, l.quantity, l.price, l.discount, l.tax, l.total,
        (l.cost * l.quantity + 500) / 1000 AS cost, s.base_currency AS currency
        FROM sales s JOIN sale_lines l ON l.sale_id = s.id WHERE ${within("s.created_at")} ORDER BY s.created_at, s.number, l.position`, span),
      this.driver.all<SalesExport["payments"][number]>(`SELECT s.number, s.created_at AS at, p.kind, p.method, p.currency, p.amount, p.exchange_rate AS exchangeRate, p.base_amount AS base, s.base_currency AS baseCurrency, p.reference
        FROM sales s JOIN payments p ON p.sale_id = s.id WHERE ${within("s.created_at")} ORDER BY s.created_at, s.number, p.kind DESC, p.rowid`, span),
      this.driver.all<SalesExport["refunds"][number]>(`SELECT s.number, r.created_at AS at, r.kind, r.reason, r.note, r.total, r.tax, s.base_currency AS baseCurrency, r.amount, r.currency,
        r.back_method AS backMethod, r.back_amount AS backAmount, r.back_currency AS backCurrency,
        (SELECT u.name FROM activity a JOIN users u ON u.id = a.user_id WHERE a.subject_id = r.sale_id AND a.kind = r.kind AND a.created_at = r.created_at LIMIT 1) AS by
        FROM refunds r JOIN sales s ON s.id = r.sale_id WHERE ${within("r.created_at")} ORDER BY r.created_at, r.rowid`, span),
    ]);
    return { sales, lines, payments, refunds };
  }

  async bills(from: string, to: string): Promise<BillsExport> {
    this.access.need("excel");
    const span = [from, to];
    const [bills, lines, payments] = await Promise.all([
      this.driver.all<BillsExport["bills"][number]>(`SELECT b.at, b.kind, s.name AS supplier, b.category, b.note, b.document, b.due_day AS dueDay, b.currency, b.total, b.exchange_rate AS exchangeRate,
        b.base_currency AS baseCurrency, b.base_total AS baseTotal, t.owed, t.cancelled
        FROM bills b JOIN bill_state t ON t.id = b.id LEFT JOIN suppliers s ON s.id = b.supplier_id WHERE ${within("b.at")} ORDER BY b.at, b.rowid`, span),
      this.driver.all<BillsExport["lines"][number]>(`SELECT b.at, s.name AS supplier, b.document, l.name, l.presentation_name AS presentation, l.quantity, l.total, b.currency,
        b.id IN (SELECT bill_id FROM bill_cancellations) AS cancelled
        FROM bills b JOIN purchase_lines l ON l.bill_id = b.id LEFT JOIN suppliers s ON s.id = b.supplier_id WHERE ${within("b.at")} ORDER BY b.at, b.rowid, l.position`, span),
      this.driver.all<BillsExport["payments"][number]>(`SELECT p.created_at AS at, b.kind, s.name AS supplier, b.note, b.document, p.source, p.currency, p.amount,
        EXISTS (SELECT 1 FROM bill_payment_voids v WHERE v.payment_id = p.id) AS undone
        FROM bill_payments p JOIN bills b ON b.id = p.bill_id LEFT JOIN suppliers s ON s.id = b.supplier_id WHERE ${within("p.created_at")} ORDER BY p.created_at, p.rowid`, span),
    ]);
    return { bills, lines, payments };
  }

  async products(): Promise<ProductsExport> {
    this.access.need("excel");
    const [products, presentations] = await Promise.all([
      this.driver.all<ProductsExport["products"][number]>(`SELECT p.name, p.code, c.name AS category, p.price, ${costOf("p")} AS cost, t.name AS tax, p.unit, CASE p.tracked WHEN 1 THEN ${stockOf("p.id")} END AS stock, p.min_stock AS minStock
        FROM products p LEFT JOIN categories c ON c.id = p.category_id AND c.deleted_at IS NULL LEFT JOIN taxes t ON t.id = p.tax_id AND t.deleted_at IS NULL WHERE p.deleted_at IS NULL ORDER BY p.name_search, p.id`),
      this.driver.all<ProductsExport["presentations"][number]>(`SELECT p.name AS product, v.name, v.units, v.price, v.code FROM product_presentations v JOIN products p ON p.id = v.product_id
        WHERE v.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY p.name_search, p.id, v.position`),
    ]);
    return { products, presentations };
  }

  /** The total is only of what was sold in that main currency. */
  async customers(currency: string): Promise<CustomerExport[]> {
    this.access.need("excel");
    return this.driver.all<CustomerExport>(`SELECT c.name, c.phone, c.notes, COUNT(s.id) AS count, MAX(s.created_at) AS lastAt,
      COALESCE(SUM(CASE WHEN s.base_currency = ? THEN s.total - (SELECT COALESCE(SUM(r.total), 0) FROM refunds r WHERE r.sale_id = s.id) END), 0) AS total
      FROM customers c LEFT JOIN sales s ON s.customer_id = c.id AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.sale_id = s.id AND r.kind = 'cancel')
      WHERE c.deleted_at IS NULL GROUP BY c.id ORDER BY c.name_search, c.id`, [currency]);
  }
}
