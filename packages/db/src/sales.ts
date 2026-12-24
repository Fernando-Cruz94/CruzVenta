import {
  checkFreeItem, cleanText, isSaleValid, lineAmounts, rateOf, saleAmounts, settleCash, stockQuantity,
  type Business, type CashPayment, type Minor, type Unit,
} from "@cruzventa/core";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { insertRow, moveStock, OPEN_SHIFT } from "./rows.ts";

/** What the sale needs to remember about a line. Catalog lines read the rest from the product. */
export interface OpenLineInput {
  id: string;
  productId: string | null;
  /** Used only by lines that are not in the catalog. */
  name: string;
  price: Minor;
  taxId: string | null;
  quantity: number;
  /** Null or left out when it is the product itself. */
  presentationId?: string | null;
}
export interface OpenLine extends OpenLineInput {
  presentationId: string | null;
  presentationName: string | null;
  /** How much of the product each one holds. */
  units: number;
  unit: Unit;
  /** Null when nobody wrote it down, which is not the same as free. */
  cost: Minor | null;
  taxName: string | null;
  taxRate: number;
}
export interface OpenSale {
  id: string;
  /** The number on its tab. */
  slot: number;
  lines: OpenLine[];
}

export interface Sale {
  id: string;
  number: number;
  createdAt: string;
  baseCurrency: string;
  secondCurrency: string | null;
  exchangeRate: number | null;
  total: Minor;
  tax: Minor;
  rounding: Minor;
}
export interface SaleLine {
  id: string;
  name: string;
  presentationName: string | null;
  price: Minor;
  quantity: number;
  tax: Minor;
  total: Minor;
}
export interface Payment {
  id: string;
  kind: "received" | "change";
  method: "cash";
  currency: string;
  exchangeRate: number;
  amount: Minor;
  baseAmount: Minor;
}
export interface SaleDetail extends Sale {
  lines: SaleLine[];
  payments: Payment[];
}

const SALE_COLUMNS = `id, number, created_at AS createdAt, base_currency AS baseCurrency, second_currency AS secondCurrency,
  exchange_rate AS exchangeRate, total, tax, rounding FROM sales`;

const OPEN_LINES = `SELECT l.id, l.sale_id AS saleId, l.product_id AS productId, COALESCE(p.name, l.name) AS name,
  COALESCE(v.price, p.price, l.price) AS price, NULLIF((p.cost * COALESCE(v.units, 1000) + 500) / 1000, 0) AS cost,
  v.id AS presentationId, v.name AS presentationName, COALESCE(v.units, 1000) AS units, COALESCE(p.unit, 'unit') AS unit, t.id AS taxId, t.name AS taxName,
  COALESCE(t.rate, 0) AS taxRate, l.quantity
  FROM open_sale_lines l LEFT JOIN products p ON p.id = l.product_id
  LEFT JOIN product_presentations v ON v.id = l.presentation_id
  LEFT JOIN taxes t ON t.id = CASE WHEN l.product_id IS NULL THEN l.tax_id ELSE p.tax_id END`;

export class Sales {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly getBusiness: () => Promise<Business | null>;

  constructor(driver: SqlDriver, deviceId: string, getBusiness: () => Promise<Business | null>) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.getBusiness = getBusiness;
  }

  // Open sales: kept on disk, so a power cut does not lose what was already added.

  async listOpen(): Promise<OpenSale[]> {
    const [sales, lines] = await Promise.all([
      this.driver.all<{ id: string; slot: number }>(`SELECT id, slot FROM open_sales ORDER BY slot, id`),
      this.driver.all<OpenLine & { saleId: string }>(`${OPEN_LINES} ORDER BY l.position`),
    ]);
    return sales.map((sale) => ({
      ...sale, lines: lines.filter((line) => line.saleId === sale.id).map(({ saleId: _, ...line }) => line),
    }));
  }

  /**
   * Replaces the open sale. It is a single write with nothing to wait for before it,
   * so quick taps are saved in the order they were made.
   */
  async saveOpen(sale: { id: string; slot: number; lines: readonly OpenLineInput[] }): Promise<void> {
    const now = new Date().toISOString();
    await this.driver.batch([
      { sql: `DELETE FROM open_sale_lines WHERE sale_id = ?`, params: [sale.id] },
      { sql: `DELETE FROM open_sales WHERE id = ?`, params: [sale.id] },
      this.insert("open_sales", { id: sale.id, slot: sale.slot }, now),
      ...sale.lines.map((line, position) => this.insert("open_sale_lines", {
        id: line.id, sale_id: sale.id, position, product_id: line.productId,
        presentation_id: line.presentationId ?? null, name: line.productId ? null : cleanText(line.name), price: line.productId ? null : line.price,
        tax_id: line.productId ? null : line.taxId, quantity: line.quantity,
      }, now)),
    ]);
  }

  async discardOpen(id: string): Promise<void> {
    await this.driver.batch(this.closeOpen(id));
  }

  // Finished sales: written once and never changed.

  /**
   * Turns an open sale into a finished one. It is saved completely or not at all, and it keeps its id,
   * so asking twice (a double tap, or a retry after a failure) can never charge twice.
   * `expectedTotal` is what the person saw: if the prices changed since, nothing is charged.
   */
  async complete(id: string, payment: CashPayment, expectedTotal: Minor): Promise<SaleDetail> {
    const done = await this.get(id);
    if (done) return done;

    const [business, lines] = await Promise.all([
      this.getBusiness(), this.driver.all<OpenLine>(`${OPEN_LINES} WHERE l.sale_id = ? ORDER BY l.position`, [id]),
    ]);
    if (!business || !isSaleValid(lines, business.pricesIncludeTax)) throw new StoreError("invalid");
    if (lines.some((line) => !line.productId && Object.keys(checkFreeItem(line)).length)) throw new StoreError("invalid");
    if (lines.some((line) => stockQuantity(line.quantity, line.units) === null)) throw new StoreError("invalid");
    const { total, tax } = saleAmounts(lines, business.pricesIncludeTax);
    if (total !== expectedTotal) throw new StoreError("sale_changed");
    const cash = settleCash(total, business, payment);
    if (!cash || cash.missing > 0) throw new StoreError("invalid");

    if (!(await this.driver.all(OPEN_SHIFT, [this.deviceId])).length) throw new StoreError("no_shift");

    const now = new Date().toISOString();
    const pay = (kind: Payment["kind"], currency: string, amount: Minor, baseAmount: Minor) => this.insert("payments", {
      id: crypto.randomUUID(), sale_id: id, kind, method: "cash", currency, exchange_rate: rateOf(currency, business), amount, base_amount: baseAmount,
    }, now);
    try {
      await this.driver.batch([
        {
          sql: `INSERT INTO sales (id, number, base_currency, second_currency, exchange_rate, prices_include_tax, total, tax, rounding,
            shift_id, created_at, updated_at, device_id)
            VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM sales WHERE device_id = ?), ?, ?, ?, ?, ?, ?, ?, (${OPEN_SHIFT}), ?, ?, ?)`,
          params: [id, this.deviceId, business.baseCurrency, business.secondCurrency, business.exchangeRate, business.pricesIncludeTax ? 1 : 0,
            total, tax, cash.rounding, this.deviceId, now, now, this.deviceId],
        },
        ...lines.flatMap((line, position) => {
          const amounts = lineAmounts(line, business.pricesIncludeTax);
          const lineId = crypto.randomUUID();
          const sold = line.productId ? stockQuantity(line.quantity, line.units) : null;
          const saved = this.insert("sale_lines", {
            id: lineId, sale_id: id, presentation_id: line.presentationId, presentation_name: line.presentationName, stock_quantity: sold, position, product_id: line.productId, name: line.name, price: line.price, cost: line.cost,
            quantity: line.quantity, tax_name: line.taxName, tax_rate: line.taxRate, tax: amounts.tax, total: amounts.total,
          }, now);
          return sold === null ? [saved] : [saved, moveStock({
            productId: line.productId!, kind: "sale", quantity: { sql: "-?", params: [sold] }, saleLineId: lineId,
          }, crypto.randomUUID(), now, this.deviceId)];
        }),
        pay("received", payment.currency, payment.received, cash.receivedBase),
        ...(cash.change > 0 ? [pay("change", payment.changeCurrency, cash.change, cash.changeBase)] : []),
        ...this.closeOpen(id),
      ]);
    } catch (error) {
      // The save may have worked even if its answer was lost.
      const saved = await this.get(id);
      if (!saved) throw error;
      return saved;
    }
    return (await this.get(id))!;
  }

  async count(): Promise<number> {
    const rows = await this.driver.all<{ total: number }>(`SELECT COUNT(*) AS total FROM sales`);
    return rows[0]!.total;
  }

  async firstAt(): Promise<string | null> {
    const rows = await this.driver.all<{ first: string | null }>(`SELECT MIN(created_at) AS first FROM sales`);
    return rows[0]!.first;
  }

  /** Newest first. */
  list(limit: number, offset = 0): Promise<Sale[]> {
    return this.driver.all<Sale>(`SELECT ${SALE_COLUMNS} ORDER BY created_at DESC, number DESC LIMIT ? OFFSET ?`, [limit, offset]);
  }

  async get(id: string): Promise<SaleDetail | null> {
    const [sales, lines, payments] = await Promise.all([
      this.driver.all<Sale>(`SELECT ${SALE_COLUMNS} WHERE id = ?`, [id]),
      this.driver.all<SaleLine>(`SELECT id, name, presentation_name AS presentationName, price, quantity, tax, total FROM sale_lines WHERE sale_id = ? ORDER BY position`, [id]),
      this.driver.all<Payment>(
        `SELECT id, kind, method, currency, exchange_rate AS exchangeRate, amount, base_amount AS baseAmount
          FROM payments WHERE sale_id = ? ORDER BY kind DESC, id`, [id]),
    ]);
    return sales[0] ? { ...sales[0], lines, payments } : null;
  }

  private closeOpen(id: string): Statement[] {
    return [
      { sql: `DELETE FROM open_sale_lines WHERE sale_id = ?`, params: [id] },
      { sql: `DELETE FROM open_sales WHERE id = ?`, params: [id] },
    ];
  }

  private insert(table: string, values: Record<string, SqlValue>, now: string): Statement {
    return insertRow(table, values, now, this.deviceId);
  }
}
