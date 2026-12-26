import {
  checkFreeItem, cleanNote, cleanText, discountAmount, discountedLines, isDiscountValid, isSaleValid, rateOf, saleAmounts, settle, stockQuantity,
  type Business, type Discount, type DiscountInput, type Method, type Minor, type OtherMethod, type SalePayment, type Unit,
} from "@cruzventa/core";
import { doneBy, type Access } from "./access.ts";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import type { Refund, RefundItem } from "./refunds.ts";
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
  discount: Discount | null;
  customer: SaleCustomer | null;
  note: string;
}
export interface SaleCustomer {
  id: string;
  name: string;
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
  /** Already taken off the total. */
  discount: Minor;
  customer: SaleCustomer | null;
  /** Only for the business. */
  note: string;
  cancelled: boolean;
  /** How much of the total came back. */
  refunded: Minor;
}
export interface SaleLine {
  id: string;
  productId: string | null;
  unit: Unit;
  /** What it took out of the stock. */
  stockQuantity: number;
  /** Already taken off the total. */
  discount: Minor;
  returned: number;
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
  method: Method;
  currency: string;
  exchangeRate: number;
  amount: Minor;
  baseAmount: Minor;
  reference: string;
}
export interface SaleDetail extends Sale {
  /** Who charged it. */
  by: string | null;
  lines: SaleLine[];
  payments: Payment[];
  refunds: Refund[];
}

const SALE_COLUMNS = `s.id, s.number, s.created_at AS createdAt, s.base_currency AS baseCurrency, s.second_currency AS secondCurrency,
  s.exchange_rate AS exchangeRate, s.total, s.tax, s.rounding, s.discount, s.note, s.customer_id AS customerId, (SELECT c.name FROM customers c WHERE c.id = s.customer_id) AS customerName,
  EXISTS (SELECT 1 FROM refunds r WHERE r.sale_id = s.id AND r.kind = 'cancel') AS cancelled,
  (SELECT COALESCE(SUM(r.total), 0) FROM refunds r WHERE r.sale_id = s.id) AS refunded`;
interface CustomerRow { customerId: string | null; customerName: string | null }
type SaleRow = Omit<Sale, "cancelled" | "customer"> & CustomerRow & { cancelled: number };
const toCustomer = ({ customerId, customerName }: CustomerRow): SaleCustomer | null => (customerId === null ? null : { id: customerId, name: customerName! });
const toSale = <T extends SaleRow>({ cancelled, customerId, customerName, ...row }: T) => ({ ...row, cancelled: cancelled === 1, customer: toCustomer({ customerId, customerName }) });

const DISCOUNT = `discount_kind AS kind, discount_value AS value, discount_gross AS gross`;
type DiscountRow = { [K in keyof Discount]: Discount[K] | null };
const toDiscount = ({ kind, value, gross }: DiscountRow): Discount | null => (kind && value && gross ? { kind, value, gross } : null);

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
  private readonly access: Access;
  private readonly getBusiness: () => Promise<Business | null>;

  constructor(driver: SqlDriver, deviceId: string, access: Access, getBusiness: () => Promise<Business | null>) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
    this.getBusiness = getBusiness;
  }

  // Open sales: kept on disk, so a power cut does not lose what was already added.

  async listOpen(): Promise<OpenSale[]> {
    const [sales, lines] = await Promise.all([
      this.driver.all<DiscountRow & CustomerRow & { id: string; slot: number; note: string }>(
        `SELECT o.id, slot, ${DISCOUNT}, note, customer_id AS customerId, c.name AS customerName FROM open_sales o LEFT JOIN customers c ON c.id = o.customer_id ORDER BY slot, o.id`),
      this.driver.all<OpenLine & { saleId: string }>(`${OPEN_LINES} ORDER BY l.position`),
    ]);
    return sales.map((sale) => ({
      id: sale.id, slot: sale.slot, discount: toDiscount(sale), customer: toCustomer(sale), note: sale.note, lines: lines.filter((line) => line.saleId === sale.id).map(({ saleId: _, ...line }) => line),
    }));
  }

  /** Whose sale it is and what to remember about it. An empty sale can have them too. */
  async setInfo(sale: { id: string; slot: number; customer: SaleCustomer | null; note: string }): Promise<void> {
    this.access.needUser();
    const now = new Date().toISOString();
    await this.driver.batch([{
      sql: `INSERT INTO open_sales (id, slot, customer_id, note, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET customer_id = excluded.customer_id, note = excluded.note, updated_at = excluded.updated_at`,
      params: [sale.id, sale.slot, sale.customer?.id ?? null, cleanNote(sale.note), now, now, this.deviceId],
    }]);
  }

  /**
   * Replaces the open sale, but not its customer or its note. It is a single write with nothing to wait for before it,
   * so quick taps are saved in the order they were made. The discount is only kept or removed here.
   */
  async saveOpen(sale: { id: string; slot: number; lines: readonly OpenLineInput[]; discount?: Discount | null }): Promise<void> {
    const now = new Date().toISOString();
    await this.driver.batch([
      { sql: `DELETE FROM open_sale_lines WHERE sale_id = ?`, params: [sale.id] },
      {
        sql: `INSERT INTO open_sales (id, slot, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET slot = excluded.slot, updated_at = excluded.updated_at`,
        params: [sale.id, sale.slot, now, now, this.deviceId],
      },
      ...(sale.discount ? [] : [this.noDiscount(sale.id)]),
      ...sale.lines.map((line, position) => this.insert("open_sale_lines", {
        id: line.id, sale_id: sale.id, position, product_id: line.productId,
        presentation_id: line.presentationId ?? null, name: line.productId ? null : cleanText(line.name), price: line.productId ? null : line.price,
        tax_id: line.productId ? null : line.taxId, quantity: line.quantity,
      }, now)),
    ]);
  }

  /** For exactly the total on screen. If the sale changes later, it does not count. */
  async setDiscount(id: string, input: DiscountInput, gross: Minor): Promise<void> {
    const by = this.access.need("discount");
    if (!isDiscountValid(input, gross)) throw new StoreError("invalid");
    await this.driver.batch([{
      sql: `UPDATE open_sales SET discount_kind = ?, discount_value = ?, discount_gross = ?, discount_user = ?, discount_approver = ? WHERE id = ?`,
      params: [input.kind, input.value, gross, this.access.user?.id ?? null, by, id],
    }]);
  }
  async removeDiscount(id: string): Promise<void> {
    await this.driver.batch([this.noDiscount(id)]);
  }
  private noDiscount(id: string): Statement {
    return { sql: `UPDATE open_sales SET discount_kind = NULL, discount_value = NULL, discount_gross = NULL, discount_user = NULL, discount_approver = NULL WHERE id = ?`, params: [id] };
  }

  async discardOpen(id: string): Promise<void> {
    this.access.needUser();
    const [business, lines] = await Promise.all([this.getBusiness(), this.openLines(id)]);
    await this.driver.batch([
      ...this.closeOpen(id),
      ...(business && lines.length ? [this.access.log("sale_discarded", null, { amount: saleAmounts(lines, business.pricesIncludeTax).total, currency: business.baseCurrency })] : []),
    ]);
  }
  private openLines(id: string): Promise<OpenLine[]> {
    return this.driver.all<OpenLine>(`${OPEN_LINES} WHERE l.sale_id = ? ORDER BY l.position`, [id]);
  }

  // Finished sales: written once and never changed.

  /**
   * Turns an open sale into a finished one. It is saved completely or not at all, and it keeps its id,
   * so asking twice (a double tap, or a retry after a failure) can never charge twice.
   * `expectedTotal` is what the person saw: if the prices changed since, nothing is charged.
   */
  async complete(id: string, payment: SalePayment, expectedTotal: Minor): Promise<SaleDetail> {
    const done = await this.get(id);
    if (done) return done;
    this.access.needUser();

    const [business, lines, [open]] = await Promise.all([
      this.getBusiness(), this.openLines(id),
      this.driver.all<DiscountRow & { user: string | null; approver: string | null; customerId: string | null; note: string }>(`SELECT ${DISCOUNT}, customer_id AS customerId, note, discount_user AS user, discount_approver AS approver FROM open_sales WHERE id = ?`, [id]),
    ]);
    if (!business || !isSaleValid(lines, business.pricesIncludeTax)) throw new StoreError("invalid");
    if (lines.some((line) => !line.productId && Object.keys(checkFreeItem(line)).length)) throw new StoreError("invalid");
    if (lines.some((line) => stockQuantity(line.quantity, line.units) === null)) throw new StoreError("invalid");
    const gross = saleAmounts(lines, business.pricesIncludeTax).total;
    const discount = discountAmount(open ? toDiscount(open) : null, gross);
    const amounts = discountedLines(lines, business.pricesIncludeTax, discount);
    const total = gross - discount;
    const tax = amounts.reduce((sum, line) => sum + line.tax, 0);
    if (total !== expectedTotal) throw new StoreError("sale_changed");
    const paid = settle(total, business, payment);
    if (!paid || paid.missing > 0) throw new StoreError("invalid");

    if (!(await this.driver.all(OPEN_SHIFT, [this.deviceId])).length) throw new StoreError("no_shift");

    const now = new Date().toISOString();
    const pay = (kind: Payment["kind"], method: Method, currency: string, amount: Minor, baseAmount: Minor, reference = "") => this.insert("payments", {
      id: crypto.randomUUID(), sale_id: id, kind, method, currency, exchange_rate: rateOf(currency, business), amount, base_amount: baseAmount, reference: cleanText(reference),
    }, now);
    try {
      await this.driver.batch([
        {
          sql: `INSERT INTO sales (id, number, base_currency, second_currency, exchange_rate, prices_include_tax, total, tax, rounding, discount, customer_id, note,
            shift_id, created_at, updated_at, device_id)
            VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM sales WHERE device_id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (${OPEN_SHIFT}), ?, ?, ?)`,
          params: [id, this.deviceId, business.baseCurrency, business.secondCurrency, business.exchangeRate, business.pricesIncludeTax ? 1 : 0,
            total, tax, paid.rounding, discount, open?.customerId ?? null, open?.note ?? "", this.deviceId, now, now, this.deviceId],
        },
        ...lines.flatMap((line, position) => {
          const lineId = crypto.randomUUID();
          const sold = line.productId ? stockQuantity(line.quantity, line.units) : null;
          const saved = this.insert("sale_lines", {
            id: lineId, sale_id: id, presentation_id: line.presentationId, presentation_name: line.presentationName, stock_quantity: sold, position, product_id: line.productId, name: line.name, price: line.price, cost: line.cost,
            quantity: line.quantity, tax_name: line.taxName, tax_rate: line.taxRate, ...amounts[position]!,
          }, now);
          return sold === null ? [saved] : [saved, moveStock({
            productId: line.productId!, kind: "sale", quantity: { sql: "-?", params: [sold] }, saleLineId: lineId,
          }, crypto.randomUUID(), now, this.deviceId)];
        }),
        ...payment.tenders.map((one, n) => pay("received", one.method, one.currency, one.amount, paid.bases[n]!, one.reference)),
        ...(paid.change > 0 ? [pay("change", "cash", payment.changeCurrency, paid.change, paid.changeBase)] : []),
        ...this.closeOpen(id),
        this.access.log("sale", id, { amount: total, currency: business.baseCurrency }, null, now),
        ...(discount ? [this.access.write("discount", id, { amount: discount, currency: business.baseCurrency }, open!.user, open!.approver, now)] : []),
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
  async list(limit: number, customerId?: string): Promise<Sale[]> {
    return (await this.driver.all<SaleRow>(`SELECT ${SALE_COLUMNS} FROM sales s${customerId ? " WHERE s.customer_id = ?" : ""} ORDER BY s.created_at DESC, s.number DESC LIMIT ?`,
      [...(customerId ? [customerId] : []), limit])).map(toSale);
  }

  async get(id: string): Promise<SaleDetail | null> {
    const [sales, lines, payments, refunds, items] = await Promise.all([
      this.driver.all<SaleRow & { by: string | null }>(`SELECT ${SALE_COLUMNS}, ${doneBy("s.id", "'sale'")} AS by FROM sales s WHERE s.id = ?`, [id]),
      this.driver.all<SaleLine>(
        `SELECT l.id, l.product_id AS productId, COALESCE(p.unit, 'unit') AS unit, COALESCE(l.stock_quantity, l.quantity) AS stockQuantity, l.name,
          l.presentation_name AS presentationName, l.price, l.quantity, l.tax, l.total, l.discount,
          (SELECT COALESCE(SUM(r.quantity), 0) FROM refund_lines r WHERE r.sale_line_id = l.id) AS returned
          FROM sale_lines l LEFT JOIN products p ON p.id = l.product_id WHERE l.sale_id = ? ORDER BY l.position`, [id]),
      this.driver.all<Payment>(
        `SELECT id, kind, method, currency, exchange_rate AS exchangeRate, amount, base_amount AS baseAmount, reference
          FROM payments WHERE sale_id = ? ORDER BY kind DESC, rowid`, [id]),
      this.driver.all<Omit<Refund, "items" | "back"> & { backMethod: OtherMethod | null; backCurrency: string; backAmount: number; backBase: number }>(
        `SELECT r.id, r.kind, r.reason, r.note, r.currency, r.total, r.amount, r.created_at AS createdAt,
          r.back_method AS backMethod, r.back_currency AS backCurrency, r.back_amount AS backAmount, r.back_base AS backBase,
          (SELECT u.name FROM activity a JOIN users u ON u.id = a.user_id WHERE a.subject_id = r.sale_id AND a.kind = r.kind AND a.created_at = r.created_at LIMIT 1) AS by
          FROM refunds r WHERE r.sale_id = ? ORDER BY r.created_at, r.rowid`, [id]),
      this.driver.all<Omit<RefundItem, "damaged"> & { refundId: string; damaged: number }>(
        `SELECT i.refund_id AS refundId, i.sale_line_id AS lineId, i.quantity, i.damaged FROM refund_lines i JOIN refunds r ON r.id = i.refund_id
          WHERE r.sale_id = ? ORDER BY i.rowid`, [id]),
    ]);
    return sales[0] ? {
      ...toSale(sales[0]), lines, payments,
      refunds: refunds.map(({ backMethod, backCurrency, backAmount, backBase, ...refund }) => ({
        ...refund, back: backMethod && { method: backMethod, currency: backCurrency, amount: backAmount, base: backBase }, items: items.filter((item) => item.refundId === refund.id).map(({ lineId, quantity, damaged }) => ({ lineId, quantity, damaged: damaged === 1 })),
      })),
    } : null;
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
