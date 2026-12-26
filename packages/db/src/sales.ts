import {
  chargedLines, checkFreeItem, cleanNote, cleanText, discountAmount, isDiscountValid, isPricedSaleValid, MAX_STOCK, pointsOff, priceSale, rateOf, settle, stockQuantity,
  type AppliedPromotion, type Business, type Discount, type DiscountInput, type Method, type Minor, type OtherMethod, type PricedSale, type SalePayment, type Unit,
} from "@cruzventa/core";
import { doneBy, type Access } from "./access.ts";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import type { Combos } from "./combos.ts";
import type { Points } from "./points.ts";
import type { Prices } from "./prices.ts";
import type { Refund, RefundItem } from "./refunds.ts";
import { costOf, insertRow, moveStock, OPEN_SHIFT } from "./rows.ts";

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
  categoryId: string | null;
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
  /** The list of prices it uses, or null for the usual ones. */
  priceListId: string | null;
  /** How many the customer wants to use. Only the ones that fit in the total count. */
  points: number;
}
/** What is charged for a line, with everything decided. */
export interface ChargeLine {
  productId: string | null;
  presentationId: string | null;
  presentationName: string | null;
  name: string;
  /** How much of the product each one holds. */
  units: number;
  quantity: number;
  cost: Minor | null;
  taxName: string | null;
  taxRate: number;
  price: Minor;
  regularPrice: Minor | null;
  promotion: AppliedPromotion | null;
  total: Minor;
  tax: Minor;
  discount: Minor;
}
/** A sale ready to be written, now or when it is delivered. */
export interface Charge {
  lines: ChargeLine[];
  promotion: AppliedPromotion | null;
  promoted: Minor;
  /** All of it: promotions, by hand and with points. */
  discount: Minor;
  total: Minor;
  tax: Minor;
  pricesIncludeTax: boolean;
  listName: string | null;
  customerId: string | null;
  note: string;
  points: number;
  pointsOff: Minor;
}
export interface SaleDraft {
  charge: Charge;
  withPoints: Charge;
  logDiscount(now: string): Statement[];
}
/** Money that was received before the sale, as it was received. */
export interface AdvancePaid {
  id: string;
  method: Method;
  currency: string;
  exchangeRate: number;
  amount: Minor;
  base: Minor;
  reference: string;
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
  /** Already taken off the total: promotions and what was given by hand. */
  discount: Minor;
  /** The part of the discount that came from promotions. */
  promoted: Minor;
  /** The points used to pay less, and what they took off. It is part of the discount. */
  points: number;
  pointsOff: Minor;
  /** The list of prices it used, with the name it had. */
  priceList: string | null;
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
  /** Of a combo, what it took out of each product. */
  parts: Array<{ productId: string; name: string; quantity: number }>;
  /** Already taken off the total. */
  discount: Minor;
  returned: number;
  name: string;
  presentationName: string | null;
  price: Minor;
  /** The usual price, when it was sold at another one. */
  regularPrice: Minor | null;
  quantity: number;
  tax: Minor;
  total: Minor;
}
export interface SalePromotion {
  /** Null when it was for the whole sale. */
  lineId: string | null;
  name: string;
  amount: Minor;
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
  /** It was received before, for the order. */
  advance: boolean;
}
export interface SaleDetail extends Sale {
  /** The points it gave. */
  earned: number;
  /** Who charged it. */
  by: string | null;
  lines: SaleLine[];
  payments: Payment[];
  promotions: SalePromotion[];
  refunds: Refund[];
}

const SALE_COLUMNS = `s.id, s.number, s.created_at AS createdAt, s.base_currency AS baseCurrency, s.second_currency AS secondCurrency,
  s.exchange_rate AS exchangeRate, s.total, s.tax, s.rounding, s.discount, s.promoted, s.points, s.points_off AS pointsOff, s.price_list AS priceList, s.note, s.customer_id AS customerId, (SELECT c.name FROM customers c WHERE c.id = s.customer_id) AS customerName,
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
  COALESCE(v.price, p.price, l.price) AS price, NULLIF((${costOf("p")} * COALESCE(v.units, 1000) + 500) / 1000, 0) AS cost,
  v.id AS presentationId, v.name AS presentationName, p.category_id AS categoryId, COALESCE(v.units, 1000) AS units, COALESCE(p.unit, 'unit') AS unit, t.id AS taxId, t.name AS taxName,
  COALESCE(t.rate, 0) AS taxRate, l.quantity
  FROM open_sale_lines l LEFT JOIN products p ON p.id = l.product_id
  LEFT JOIN product_presentations v ON v.id = l.presentation_id
  LEFT JOIN taxes t ON t.id = CASE WHEN l.product_id IS NULL THEN l.tax_id ELSE p.tax_id END`;

export class Sales {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly access: Access;
  private readonly prices: Prices;
  private readonly combos: Combos;
  private readonly points: Points;
  private readonly getBusiness: () => Promise<Business | null>;

  constructor(driver: SqlDriver, deviceId: string, access: Access, prices: Prices, combos: Combos, points: Points, getBusiness: () => Promise<Business | null>) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
    this.prices = prices;
    this.combos = combos;
    this.points = points;
    this.getBusiness = getBusiness;
  }

  // Open sales: kept on disk, so a power cut does not lose what was already added.

  async listOpen(): Promise<OpenSale[]> {
    const [sales, lines] = await Promise.all([
      this.driver.all<DiscountRow & CustomerRow & { id: string; slot: number; note: string; priceListId: string | null; points: number }>(
        `SELECT o.id, slot, ${DISCOUNT}, note, o.price_list_id AS priceListId, o.points, customer_id AS customerId, c.name AS customerName FROM open_sales o LEFT JOIN customers c ON c.id = o.customer_id ORDER BY slot, o.id`),
      this.driver.all<OpenLine & { saleId: string }>(`${OPEN_LINES} ORDER BY l.position`),
    ]);
    return sales.map((sale) => ({
      id: sale.id, slot: sale.slot, discount: toDiscount(sale), customer: toCustomer(sale), note: sale.note, priceListId: sale.priceListId, points: sale.points, lines: lines.filter((line) => line.saleId === sale.id).map(({ saleId: _, ...line }) => line),
    }));
  }

  /**
   * Whose sale it is and what to remember about it. An empty sale can have them too.
   * A new customer brings the list of prices it has; the one it left goes with it. Says which list the sale has now.
   */
  async setInfo(sale: { id: string; slot: number; customer: SaleCustomer | null; note: string }): Promise<string | null> {
    this.access.needUser();
    const [[old], [next]] = await Promise.all([
      this.driver.all<{ customerId: string | null; list: string | null; own: string | null }>(
        `SELECT o.customer_id AS customerId, o.price_list_id AS list, c.price_list_id AS own FROM open_sales o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`, [sale.id]),
      this.driver.all<{ list: string | null }>(`SELECT price_list_id AS list FROM customers WHERE id = ?`, [sale.customer?.id ?? null]),
    ]);
    const byHand = old && old.list !== old.own ? old.list : null;
    const list = old && old.customerId === (sale.customer?.id ?? null) ? old.list : next?.list ?? byHand;
    const now = new Date().toISOString();
    await this.driver.batch([{
      sql: `INSERT INTO open_sales (id, slot, customer_id, note, price_list_id, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET points = IIF(customer_id IS excluded.customer_id, points, 0), customer_id = excluded.customer_id, note = excluded.note, price_list_id = excluded.price_list_id, updated_at = excluded.updated_at`,
      params: [sale.id, sale.slot, sale.customer?.id ?? null, cleanNote(sale.note), list, now, now, this.deviceId],
    }]);
    return list;
  }

  /** Pays part of it with the points of its customer. Zero uses none. */
  async setPoints(id: string, points: number): Promise<void> {
    this.access.needUser();
    const [open] = await this.driver.all<{ customerId: string | null }>(`SELECT customer_id AS customerId FROM open_sales WHERE id = ?`, [id]);
    if (!open?.customerId || !Number.isSafeInteger(points) || points < 0) throw new StoreError("invalid");
    if (points > 0 && points > (await this.points.balance(open.customerId))) throw new StoreError("points_changed");
    await this.driver.batch([{ sql: `UPDATE open_sales SET points = ? WHERE id = ? AND customer_id = ?`, params: [points, id, open.customerId] }]);
  }

  /** Charges with another list of prices, whoever the customer is. It is like giving a discount. */
  async setPriceList(sale: { id: string; slot: number }, listId: string | null): Promise<void> {
    const by = this.access.need("discount");
    const list = listId === null ? null : (await this.prices.lists()).find((one) => one.id === listId);
    if (list === undefined) throw new StoreError("not_found");
    const now = new Date().toISOString();
    await this.driver.batch([{
      sql: `INSERT INTO open_sales (id, slot, price_list_id, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET price_list_id = excluded.price_list_id, updated_at = excluded.updated_at`,
      params: [sale.id, sale.slot, listId, now, now, this.deviceId],
    }, ...(list ? [this.access.log("list_used", sale.id, { name: list.name }, by, now)] : [])]);
  }

  /**
   * Replaces the open sale, but not its customer, its note or its list of prices. It is a single write with nothing to wait for before it,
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
    const [business, lines, [open]] = await Promise.all([this.getBusiness(), this.openLines(id), this.driver.all<{ list: string | null }>(`SELECT price_list_id AS list FROM open_sales WHERE id = ?`, [id])]);
    const amount = business && lines.length ? (await this.price(lines, business, open?.list ?? null, new Date())).total : 0;
    await this.driver.batch([
      ...this.closeOpen(id),
      ...(business && lines.length ? [this.access.log("sale_discarded", null, { amount, currency: business.baseCurrency })] : []),
    ]);
  }
  private openLines(id: string): Promise<OpenLine[]> {
    return this.driver.all<OpenLine>(`${OPEN_LINES} WHERE l.sale_id = ? ORDER BY l.position`, [id]);
  }

  /** With the prices, lists and promotions of this moment. */
  private async price(lines: readonly OpenLine[], business: Business, listId: string | null, now: Date): Promise<PricedSale & { listName: string | null }> {
    const book = await this.prices.book([...new Set(lines.flatMap((line) => line.productId ?? []))]);
    return { ...priceSale(lines, business.pricesIncludeTax, book, listId, now), listName: book.lists.find((one) => one.id === listId)?.name ?? null };
  }

  // Finished sales: written once and never changed.

  /** What an open sale would charge right now, without its points. */
  async draft(id: string, business: Business, at: Date): Promise<SaleDraft> {
    const [lines, [open]] = await Promise.all([
      this.openLines(id),
      this.driver.all<DiscountRow & { user: string | null; approver: string | null; customerId: string | null; note: string; list: string | null; points: number }>(`SELECT ${DISCOUNT}, price_list_id AS list, customer_id AS customerId, note, points, discount_user AS user, discount_approver AS approver FROM open_sales WHERE id = ?`, [id]),
    ]);
    const priced = await this.price(lines, business, open?.list ?? null, at);
    if (!isPricedSaleValid(lines, priced, business.pricesIncludeTax)) throw new StoreError("invalid");
    if (lines.some((line) => !line.productId && Object.keys(checkFreeItem(line)).length)) throw new StoreError("invalid");
    if (lines.some((line) => stockQuantity(line.quantity, line.units) === null)) throw new StoreError("invalid");
    const discount = discountAmount(open ? toDiscount(open) : null, priced.total);
    const left = priced.total - discount;
    const used = open?.customerId ? pointsOff(open.points, left, business.points) : { points: 0, off: 0 };
    const build = (off: Minor): Charge => {
      const amounts = chargedLines(priced, discount + off);
      return {
        lines: lines.map((line, n) => ({
          productId: line.productId, presentationId: line.presentationId, presentationName: line.presentationName, name: line.name, units: line.units, quantity: line.quantity, cost: line.cost,
          taxName: line.taxName, taxRate: line.taxRate, price: priced.lines[n]!.price, regularPrice: priced.lines[n]!.regularPrice, promotion: priced.lines[n]!.promotion, ...amounts[n]!,
        })),
        promotion: priced.promotion, promoted: priced.promoted, discount: discount + off + priced.promoted, total: left - off, tax: amounts.reduce((sum, line) => sum + line.tax, 0),
        pricesIncludeTax: business.pricesIncludeTax, listName: priced.listName, customerId: open?.customerId ?? null, note: open?.note ?? "", points: 0, pointsOff: 0,
      };
    };
    return {
      charge: build(0), withPoints: { ...build(used.off), points: used.points, pointsOff: used.off },
      /** Who gave the discount by hand, for the log. */
      logDiscount: (now) => (discount ? [this.access.write("discount", id, { amount: discount, currency: business.baseCurrency }, open!.user, open!.approver, now)] : []),
    };
  }

  /**
   * Turns an open sale into a finished one. It is saved completely or not at all, and it keeps its id,
   * so asking twice (a double tap, or a retry after a failure) can never charge twice.
   * `expectedTotal` is what the person saw: if the prices changed since, nothing is charged.
   */
  async complete(id: string, payment: SalePayment, expectedTotal: Minor): Promise<SaleDetail> {
    const done = await this.get(id);
    if (done) return done;
    this.access.needUser();
    const business = await this.getBusiness();
    if (!business) throw new StoreError("invalid");
    const at = new Date();
    const draft = await this.draft(id, business, at);
    const charge = draft.withPoints;
    if (charge.total !== expectedTotal) throw new StoreError("sale_changed");
    if (charge.points && charge.points > (await this.points.balance(charge.customerId!))) throw new StoreError("points_changed");
    const now = at.toISOString();
    return this.finish(id, charge, { payment, advances: [], left: charge.total }, business, now, [...this.closeOpen(id), ...draft.logDiscount(now)]);
  }

  /** Writes a sale with everything it moves. `left` is what the payment has to cover: nothing when the advances were enough. */
  async finish(id: string, charge: Charge, { payment, advances, left }: { payment: SalePayment | null; advances: readonly AdvancePaid[]; left: Minor }, business: Business, now: string, extra: readonly Statement[]): Promise<SaleDetail> {
    const paid = payment && settle(left, business, payment);
    if ((left > 0 && !payment) || (payment && (!paid || paid.missing > 0)) || (payment && advances.length && left === 0)) throw new StoreError("invalid");
    if (!(await this.driver.all(OPEN_SHIFT, [this.deviceId])).length) throw new StoreError("no_shift");
    const { lines, total } = charge;
    // What had been received can differ from the total only by what coins cannot count.
    const rounding = (paid?.rounding ?? 0) + advances.reduce((sum, one) => sum + one.base, 0) + left - total;

    const parts = await this.combos.parts([...new Set(lines.flatMap((line) => line.productId ?? []))]);
    /** Selling a combo takes out what it is made of. */
    const takeParts = (line: ChargeLine, lineId: string): Statement[] => (parts.get(line.productId ?? "") ?? []).flatMap((item) => {
      const quantity = stockQuantity(line.quantity, item.quantity);
      if (quantity === null || quantity > MAX_STOCK) throw new StoreError("invalid");
      const partId = crypto.randomUUID();
      return [
        this.insert("sale_line_parts", { id: partId, sale_line_id: lineId, product_id: item.productId, quantity }, now),
        moveStock({ productId: item.productId, kind: "combo", quantity: { sql: "-?", params: [quantity] }, salePartId: partId }, crypto.randomUUID(), now, this.deviceId),
      ];
    });
    const promote = (one: AppliedPromotion | null, lineId: string | null): Statement[] => (one ? [this.insert("sale_promotions", {
      id: crypto.randomUUID(), sale_id: id, sale_line_id: lineId, promotion_id: one.id, name: one.name, amount: one.amount,
    }, now)] : []);
    const pay = (kind: Payment["kind"], method: Method, currency: string, rate: number, amount: Minor, baseAmount: Minor, reference = "", advanceId: string | null = null) => this.insert("payments", {
      id: crypto.randomUUID(), sale_id: id, kind, method, currency, exchange_rate: rate, amount, base_amount: baseAmount, reference: cleanText(reference), order_payment_id: advanceId,
    }, now);
    try {
      await this.driver.batch([
        {
          sql: `INSERT INTO sales (id, number, base_currency, second_currency, exchange_rate, prices_include_tax, total, tax, rounding, discount, promoted, price_list, customer_id, note, points, points_off,
            shift_id, created_at, updated_at, device_id)
            VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM sales WHERE device_id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (${OPEN_SHIFT}), ?, ?, ?)`,
          params: [id, this.deviceId, business.baseCurrency, business.secondCurrency, business.exchangeRate, charge.pricesIncludeTax ? 1 : 0,
            total, charge.tax, rounding, charge.discount, charge.promoted, charge.listName, charge.customerId, charge.note, charge.points, charge.pointsOff, this.deviceId, now, now, this.deviceId],
        },
        ...lines.flatMap((line, position) => {
          const lineId = crypto.randomUUID();
          const sold = line.productId ? stockQuantity(line.quantity, line.units) : null;
          const saved = this.insert("sale_lines", {
            id: lineId, sale_id: id, presentation_id: line.presentationId, presentation_name: line.presentationName, stock_quantity: sold, position, product_id: line.productId, name: line.name, price: line.price, regular_price: line.regularPrice, cost: line.cost,
            quantity: line.quantity, tax_name: line.taxName, tax_rate: line.taxRate, total: line.total, tax: line.tax, discount: line.discount,
          }, now);
          return sold === null ? [saved] : [saved, ...promote(line.promotion, lineId), moveStock({
            productId: line.productId!, kind: "sale", quantity: { sql: "-?", params: [sold] }, saleLineId: lineId,
          }, crypto.randomUUID(), now, this.deviceId), ...takeParts(line, lineId)];
        }),
        ...promote(charge.promotion, null),
        ...advances.map((one) => pay("received", one.method, one.currency, one.exchangeRate, one.amount, one.base, one.reference, one.id)),
        ...(payment?.tenders ?? []).map((one, n) => pay("received", one.method, one.currency, rateOf(one.currency, business), one.amount, paid!.bases[n]!, one.reference)),
        ...(paid && paid.change > 0 ? [pay("change", "cash", payment!.changeCurrency, rateOf(payment!.changeCurrency, business), paid.change, paid.changeBase)] : []),
        ...this.points.ofSale({ id, customerId: charge.customerId, total, used: charge.points }, business.points, now),
        this.access.log("sale", id, { amount: total, currency: business.baseCurrency }, null, now),
        ...extra,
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
    const [sales, lines, parts, payments, promotions, refunds, items] = await Promise.all([
      this.driver.all<SaleRow & { by: string | null; earned: number }>(`SELECT ${SALE_COLUMNS}, ${doneBy("s.id", "'sale'")} AS by,
        (SELECT COALESCE(SUM(m.points), 0) FROM point_movements m WHERE m.sale_id = s.id AND m.kind = 'earned') AS earned FROM sales s WHERE s.id = ?`, [id]),
      this.driver.all<Omit<SaleLine, "parts">>(
        `SELECT l.id, l.product_id AS productId, COALESCE(p.unit, 'unit') AS unit, COALESCE(l.stock_quantity, l.quantity) AS stockQuantity, l.name,
          l.presentation_name AS presentationName, l.price, l.regular_price AS regularPrice, l.quantity, l.tax, l.total, l.discount,
          (SELECT COALESCE(SUM(r.quantity), 0) FROM refund_lines r WHERE r.sale_line_id = l.id) AS returned
          FROM sale_lines l LEFT JOIN products p ON p.id = l.product_id WHERE l.sale_id = ? ORDER BY l.position`, [id]),
      this.driver.all<SaleLine["parts"][number] & { lineId: string }>(
        `SELECT c.sale_line_id AS lineId, c.product_id AS productId, p.name, c.quantity FROM sale_lines l JOIN sale_line_parts c ON c.sale_line_id = l.id JOIN products p ON p.id = c.product_id WHERE l.sale_id = ? ORDER BY c.rowid`, [id]),
      this.driver.all<Omit<Payment, "advance"> & { advance: number }>(
        `SELECT id, kind, method, currency, exchange_rate AS exchangeRate, amount, base_amount AS baseAmount, reference, order_payment_id IS NOT NULL AS advance
          FROM payments WHERE sale_id = ? ORDER BY kind DESC, rowid`, [id]),
      this.driver.all<SalePromotion>(`SELECT sale_line_id AS lineId, name, amount FROM sale_promotions WHERE sale_id = ? ORDER BY rowid`, [id]),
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
      ...toSale(sales[0]), lines: lines.map((line) => ({ ...line, parts: parts.filter((part) => part.lineId === line.id).map(({ lineId: _, ...part }) => part) })), payments: payments.map((one) => ({ ...one, advance: one.advance === 1 })), promotions,
      refunds: refunds.map(({ backMethod, backCurrency, backAmount, backBase, ...refund }) => ({
        ...refund, back: backMethod && { method: backMethod, currency: backCurrency, amount: backAmount, base: backBase }, items: items.filter((item) => item.refundId === refund.id).map(({ lineId, quantity, damaged }) => ({ lineId, quantity, damaged: damaged === 1 })),
      })),
    } : null;
  }

  closeOpen(id: string): Statement[] {
    return [
      { sql: `DELETE FROM open_sale_lines WHERE sale_id = ?`, params: [id] },
      { sql: `DELETE FROM open_sales WHERE id = ?`, params: [id] },
    ];
  }

  private insert(table: string, values: Record<string, SqlValue>, now: string): Statement {
    return insertRow(table, values, now, this.deviceId);
  }
}
