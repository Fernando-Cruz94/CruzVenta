import {
  canBecome, checkOrder, cleanNote, cleanText, inBase, isAdvanceValid, orderLeft, phoneDigits, rateOf, searchText, stockQuantity,
  type AppliedPromotion, type Business, type Method, type Minor, type OrderInput, type OrderKind, type OrderState, type SalePayment, type Tender, type Unit,
} from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { Combos } from "./combos.ts";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { costOf, escapeLike, insertRow, OPEN_SHIFT, saveOnce } from "./rows.ts";
import type { AdvancePaid, ChargeLine, OpenLineInput, SaleCustomer, SaleDetail, Sales } from "./sales.ts";

export interface Order extends Omit<OrderInput, "customerId"> {
  id: string;
  number: number;
  state: OrderState;
  /** Only for an order: it is prepared and waits for its customer. */
  ready: boolean;
  customer: { id: string; name: string; phone: string } | null;
  createdAt: string;
  closedAt: string | null;
  closeNote: string;
  baseCurrency: string;
  total: Minor;
  tax: Minor;
  discount: Minor;
  promoted: Minor;
  /** Received and not given back, in the main currency. */
  paid: Minor;
  /** What is missing to deliver it. */
  left: Minor;
  /** Of the sale it became. */
  saleNumber: number | null;
}
export interface OrderLine extends Omit<ChargeLine, "cost"> {
  id: string;
  unit: Unit;
}
export interface OrderPayment extends AdvancePaid {
  createdAt: string;
  /** When it was given back. */
  returnedAt: string | null;
}
export interface OrderDetail extends Order {
  /** Who wrote it down. */
  by: string | null;
  lines: OrderLine[];
  promotion: AppliedPromotion | null;
  payments: OrderPayment[];
}
export interface OrderQuery {
  /** Closed ones are the delivered and the cancelled. */
  closed?: boolean;
  kind?: OrderKind | null;
  /** The name or the phone of the customer, or the number of the order. */
  text?: string;
  customerId?: string;
  limit: number;
}

const LIVE = `p.kind = 'in' AND NOT EXISTS (SELECT 1 FROM order_payments b WHERE b.back_of = p.id)`;
const paidIn = (condition: string) => `(SELECT COALESCE(SUM(p.base_amount), 0) FROM order_payments p WHERE p.order_id = o.id AND ${LIVE} AND ${condition})`;
const COLUMNS = `o.id, o.number, o.kind, o.state, o.ready, o.day, o.place, o.note, o.created_at AS createdAt, o.closed_at AS closedAt, o.close_note AS closeNote, o.base_currency AS baseCurrency,
  o.total, o.tax, o.discount, o.promoted, o.customer_id AS customerId, c.name AS customerName, c.phone AS customerPhone, ${paidIn("p.method = 'cash'")} AS cash, ${paidIn("p.method <> 'cash'")} AS other,
  (SELECT s.number FROM sales s WHERE s.id = o.id) AS saleNumber`;
type Row = Omit<Order, "ready" | "customer" | "paid" | "left"> & { ready: number; customerId: string | null; customerName: string; customerPhone: string; cash: Minor; other: Minor };

/** Sales kept for later. The money and the products only become a sale when it is delivered, all at once. */
export class Orders {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly access: Access;
  private readonly sales: Sales;
  private readonly combos: Combos;
  private readonly getBusiness: () => Promise<Business | null>;

  constructor(driver: SqlDriver, deviceId: string, access: Access, sales: Sales, combos: Combos, getBusiness: () => Promise<Business | null>) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
    this.sales = sales;
    this.combos = combos;
    this.getBusiness = getBusiness;
  }

  /** Open ones by their day, and closed ones with the newest first. */
  async list({ limit, ...query }: OrderQuery): Promise<Order[]> {
    const business = await this.business();
    const { where, params } = this.filter(query);
    const rows = await this.driver.all<Row>(`SELECT ${COLUMNS} FROM orders o LEFT JOIN customers c ON c.id = o.customer_id ${where}
      ORDER BY ${query.closed ? "o.closed_at DESC, o.rowid DESC" : "o.day IS NULL, o.day, o.rowid DESC"} LIMIT ?`, [...params, limit]);
    return rows.map((row) => this.toOrder(row, business));
  }
  async count(query: Omit<OrderQuery, "limit">): Promise<number> {
    const { where, params } = this.filter(query);
    return (await this.driver.all<{ total: number }>(`SELECT COUNT(*) AS total FROM orders o LEFT JOIN customers c ON c.id = o.customer_id ${where}`, params))[0]!.total;
  }
  private filter({ closed = false, kind, text = "", customerId }: Omit<OrderQuery, "limit">): { where: string; params: SqlValue[] } {
    const words = searchText(text).split(" ").filter(Boolean);
    const digits = phoneDigits(text);
    const number = /^\d{1,9}$/.test(text.trim()) ? Number(text) : -1;
    // A short number is the one of the order. Written whole, it can also be a phone.
    const isPhone = digits.length > 3 && !/\p{L}/u.test(text);
    return {
      where: `WHERE o.state ${closed ? "<>" : "="} 'open'${kind ? " AND o.kind = ?" : ""}${customerId ? " AND o.customer_id = ?" : ""}${
        words.length ? ` AND (o.number = ? OR (${words.map(() => `c.name_search LIKE ? ESCAPE '\\'`).join(" AND ")})${isPhone ? " OR c.phone_digits LIKE ?" : ""})` : ""}`,
      params: [...(kind ? [kind] : []), ...(customerId ? [customerId] : []), ...(words.length ? [number, ...words.map((word) => `%${escapeLike(word)}%`), ...(isPhone ? [`%${digits}%`] : [])] : [])],
    };
  }

  /** What needs attention on a day: orders to deliver, late ones included, and layaways whose last day passed. */
  async due(today: string): Promise<{ orders: number; layaways: number }> {
    return (await this.driver.all<{ orders: number; layaways: number }>(`SELECT COALESCE(SUM(kind = 'order' AND day <= ?), 0) AS orders, COALESCE(SUM(kind = 'layaway' AND day < ?), 0) AS layaways
      FROM orders WHERE state = 'open' AND kind <> 'quote' AND day IS NOT NULL`, [today, today]))[0]!;
  }

  async get(id: string): Promise<OrderDetail | null> {
    const [rows, lines, promotions, payments] = await Promise.all([
      this.driver.all<Row & { by: string | null }>(`SELECT ${COLUMNS}, (SELECT u.name FROM activity a JOIN users u ON u.id = a.user_id WHERE a.subject_id = o.id AND a.kind = 'order_new' LIMIT 1) AS by
        FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`, [id]),
      this.driver.all<Omit<OrderLine, "promotion">>(`SELECT l.id, l.product_id AS productId, l.presentation_id AS presentationId, l.presentation_name AS presentationName, l.name, l.units, l.quantity,
        l.tax_name AS taxName, l.tax_rate AS taxRate, l.price, l.regular_price AS regularPrice, l.total, l.tax, l.discount, COALESCE(p.unit, 'unit') AS unit
        FROM order_lines l LEFT JOIN products p ON p.id = l.product_id WHERE l.order_id = ? ORDER BY l.position`, [id]),
      this.driver.all<AppliedPromotion & { lineId: string | null }>(`SELECT order_line_id AS lineId, promotion_id AS id, name, amount FROM order_promotions WHERE order_id = ? ORDER BY rowid`, [id]),
      this.driver.all<OrderPayment>(`SELECT p.id, p.method, p.currency, p.exchange_rate AS exchangeRate, p.amount, p.base_amount AS base, p.reference, p.created_at AS createdAt,
        (SELECT b.created_at FROM order_payments b WHERE b.back_of = p.id) AS returnedAt FROM order_payments p WHERE p.order_id = ? AND p.kind = 'in' ORDER BY p.rowid`, [id]),
    ]);
    if (!rows[0]) return null;
    const { by, ...row } = rows[0];
    const promotionOf = (lineId: string | null): AppliedPromotion | null => {
      const found = promotions.find((one) => one.lineId === lineId);
      return found ? { id: found.id, name: found.name, amount: found.amount } : null;
    };
    return { ...this.toOrder(row, await this.business()), by, lines: lines.map((line) => ({ ...line, promotion: promotionOf(line.id) })), promotion: promotionOf(null), payments };
  }

  /**
   * Keeps an open sale for later, with the prices it has now. It keeps its id, so asking twice makes one.
   * `expectedTotal` is what the person saw, without points: those are only used when paying.
   */
  async create(id: string, input: OrderInput, expectedTotal: Minor): Promise<OrderDetail> {
    this.access.needUser();
    await saveOnce(this.driver, `SELECT 1 FROM orders WHERE id = ?`, id, async () => {
      const customer = await this.check(input);
      const business = await this.business();
      const at = new Date();
      const { charge, logDiscount } = await this.sales.draft(id, business, at);
      if (charge.total !== expectedTotal) throw new StoreError("sale_changed");
      const now = at.toISOString();
      const insert = (table: string, values: Record<string, SqlValue>) => insertRow(table, values, now, this.deviceId);
      const promote = (one: AppliedPromotion | null, lineId: string | null): Statement[] => (one ? [insert("order_promotions", {
        id: crypto.randomUUID(), order_id: id, order_line_id: lineId, promotion_id: one.id, name: one.name, amount: one.amount,
      })] : []);
      return [
        ...this.sales.closeOpen(id),
        {
          sql: `INSERT INTO orders (id, number, kind, state, customer_id, day, place, note, base_currency, prices_include_tax, total, tax, discount, promoted, price_list, created_at, updated_at, device_id)
            VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM orders WHERE device_id = ?), ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [id, this.deviceId, ...this.details(input), business.baseCurrency, charge.pricesIncludeTax ? 1 : 0, charge.total, charge.tax, charge.discount, charge.promoted, charge.listName, now, now, this.deviceId],
        },
        ...charge.lines.flatMap((line, position) => {
          const lineId = crypto.randomUUID();
          return [insert("order_lines", {
            id: lineId, order_id: id, position, product_id: line.productId, presentation_id: line.presentationId, presentation_name: line.presentationName, name: line.name, price: line.price, regular_price: line.regularPrice,
            quantity: line.quantity, units: line.units, tax_name: line.taxName, tax_rate: line.taxRate, tax: line.tax, total: line.total, discount: line.discount,
          }), ...promote(line.promotion, lineId)];
        }),
        ...promote(charge.promotion, null),
        ...(input.kind === "quote" ? [] : await this.reserve(id, charge.lines)),
        this.access.log("order_new", id, { name: customer, amount: charge.total, currency: business.baseCurrency }, null, now),
        ...logDiscount(now),
      ];
    });
    return (await this.get(id))!;
  }

  /** Changes who it is for and when. A quote can become an order or a layaway, with the same prices. */
  async change(id: string, input: OrderInput): Promise<OrderDetail> {
    this.access.needUser();
    const order = await this.open(id);
    const customer = await this.check(input);
    if (!canBecome(order.kind, input.kind)) throw new StoreError("invalid");
    const now = new Date().toISOString();
    await this.driver.batch([
      { sql: `UPDATE orders SET kind = ?, customer_id = ?, day = ?, place = ?, note = ?, ready = IIF(kind = ?, ready, 0), updated_at = ? WHERE id = ?`, params: [...this.details(input), input.kind, now, id] },
      ...(order.kind === "quote" && input.kind !== "quote" ? await this.reserve(id, order.lines) : []),
      this.access.log("order_changed", id, { name: customer }, null, now),
    ]);
    return (await this.get(id))!;
  }

  /** Says that an order is prepared, so nobody prepares it twice. */
  async setReady(id: string, ready: boolean): Promise<OrderDetail> {
    this.access.needUser();
    if ((await this.open(id)).kind !== "order") throw new StoreError("invalid");
    await this.driver.batch([{ sql: `UPDATE orders SET ready = ?, updated_at = ? WHERE id = ?`, params: [ready ? 1 : 0, new Date().toISOString(), id] }]);
    return (await this.get(id))!;
  }

  /** Receives part of the money, or all of it. The same id never receives it twice. */
  async receive(paymentId: string, id: string, tender: Tender): Promise<OrderDetail> {
    this.access.needUser();
    await saveOnce(this.driver, `SELECT 1 FROM order_payments WHERE id = ?`, paymentId, async () => {
      const [order, business] = await Promise.all([this.open(id), this.business()]);
      if (order.kind === "quote" || !isAdvanceValid(order.left, business, tender)) throw new StoreError("invalid");
      const now = new Date().toISOString();
      return [
        insertRow("order_payments", {
          id: paymentId, order_id: id, shift_id: await this.shift(), kind: "in", back_of: null, method: tender.method, currency: tender.currency, exchange_rate: rateOf(tender.currency, business),
          amount: tender.amount, base_amount: inBase(tender.amount, tender.currency, business)!, reference: cleanText(tender.reference),
        }, now, this.deviceId),
        this.access.log("order_paid", id, { name: order.customer?.name, amount: tender.amount, currency: tender.currency }, null, now),
      ];
    });
    return (await this.get(id))!;
  }

  /** Gives back one payment exactly as it came, for example when it was written by mistake. */
  async giveBack(paymentId: string, id: string): Promise<OrderDetail> {
    const by = this.access.need("refund");
    await saveOnce(this.driver, `SELECT 1 FROM order_payments WHERE back_of = ?`, paymentId, async () => {
      const order = await this.open(id);
      const payment = order.payments.find((one) => one.id === paymentId);
      if (!payment) throw new StoreError("not_found");
      const now = new Date().toISOString();
      return [this.back(payment, id, await this.shift(), now), this.access.log("order_undone", id, { name: order.customer?.name, amount: payment.amount, currency: payment.currency }, by, now)];
    });
    return (await this.get(id))!;
  }

  /** Gives back all the money exactly as it came, and frees the products. */
  async cancel(id: string, note: string): Promise<OrderDetail> {
    this.access.needUser();
    const order = await this.get(id);
    if (!order) throw new StoreError("not_found");
    if (order.state === "cancelled") return order;
    if (order.state !== "open") throw new StoreError("order_changed");
    const money = order.payments.filter((one) => !one.returnedAt);
    const by = money.length ? this.access.need("refund") : null;
    const shift = money.length ? await this.shift() : "";
    const now = new Date().toISOString();
    await this.driver.batch([
      ...money.map((one) => this.back(one, id, shift, now)),
      { sql: `UPDATE orders SET state = 'cancelled', closed_at = ?, close_note = ?, updated_at = ? WHERE id = ?`, params: [now, cleanNote(note), now, id] },
      this.free(id),
      this.access.log("order_cancelled", id, { name: order.customer?.name, amount: order.paid, currency: order.baseCurrency }, by, now),
    ]);
    return (await this.get(id))!;
  }

  /**
   * Turns it into a finished sale, with the prices it had. It has to be paid completely: `payment` covers what is left, and is null when nothing is.
   * `expectedLeft` is what the person saw.
   */
  async deliver(id: string, payment: SalePayment | null, expectedLeft: Minor): Promise<SaleDetail> {
    const done = await this.sales.get(id);
    if (done) return done;
    this.access.needUser();
    const [order, business] = await Promise.all([this.open(id), this.business()]);
    if (order.left !== expectedLeft) throw new StoreError("order_changed");
    const [[extra], costs] = await Promise.all([
      this.driver.all<{ included: number; list: string | null }>(`SELECT prices_include_tax AS included, price_list AS list FROM orders WHERE id = ?`, [id]),
      // The profit is worked out with what the goods cost when they leave.
      this.driver.all<{ id: string; cost: Minor | null }>(`SELECT l.id, NULLIF((${costOf("p")} * l.units + 500) / 1000, 0) AS cost FROM order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = ?`, [id]),
    ]);
    const now = new Date().toISOString();
    return this.sales.finish(id, {
      lines: order.lines.map((line) => ({ ...line, cost: costs.find((one) => one.id === line.id)?.cost ?? null })), promotion: order.promotion, promoted: order.promoted, discount: order.discount,
      total: order.total, tax: order.tax, pricesIncludeTax: extra!.included === 1, listName: extra!.list, customerId: order.customer?.id ?? null, note: order.note, points: 0, pointsOff: 0,
    }, { payment, advances: order.payments.filter((one) => !one.returnedAt), left: order.left }, business, now, [
      { sql: `UPDATE orders SET state = 'done', closed_at = ?, updated_at = ? WHERE id = ?`, params: [now, now, id] }, this.free(id),
    ]);
  }

  /** What to sell again, with the prices of today. What is not sold any more is left out. */
  async linesAgain(id: string): Promise<{ lines: OpenLineInput[]; missing: number; customer: SaleCustomer | null }> {
    const [customer] = await this.driver.all<SaleCustomer>(`SELECT c.id, c.name FROM orders o JOIN customers c ON c.id = o.customer_id AND c.deleted_at IS NULL WHERE o.id = ?`, [id]);
    const rows = await this.driver.all<Omit<OpenLineInput, "id"> & { there: number }>(`SELECT l.product_id AS productId, l.presentation_id AS presentationId, l.name, l.price, l.quantity,
      (SELECT t.id FROM taxes t WHERE l.product_id IS NULL AND t.name = l.tax_name AND t.rate = l.tax_rate AND t.deleted_at IS NULL LIMIT 1) AS taxId,
      l.product_id IS NULL OR (p.deleted_at IS NULL AND (l.presentation_id IS NULL OR v.deleted_at IS NULL)) AS there
      FROM order_lines l LEFT JOIN products p ON p.id = l.product_id LEFT JOIN product_presentations v ON v.id = l.presentation_id WHERE l.order_id = ? ORDER BY l.position`, [id]);
    const lines = rows.filter((row) => row.there === 1).map(({ there: _, ...line }) => ({ ...line, id: crypto.randomUUID() }));
    return { lines, missing: rows.length - lines.length, customer: customer ?? null };
  }

  // Helpers

  private toOrder({ ready, customerId, customerName, customerPhone, cash, other, ...row }: Row, { cashRounding }: Business): Order {
    const advances = [{ method: "cash" as Method, base: cash }, { method: "card" as Method, base: other }].filter((one) => one.base > 0);
    return { ...row, ready: ready === 1, customer: customerId === null ? null : { id: customerId, name: customerName, phone: customerPhone }, paid: cash + other, left: orderLeft(row.total, advances, cashRounding) };
  }
  private async business(): Promise<Business> {
    const business = await this.getBusiness();
    if (!business) throw new StoreError("invalid");
    return business;
  }
  private async open(id: string): Promise<OrderDetail> {
    const order = await this.get(id);
    if (!order) throw new StoreError("not_found");
    if (order.state !== "open") throw new StoreError("order_changed");
    return order;
  }
  private async shift(): Promise<string> {
    const [shift] = await this.driver.all<{ id: string }>(OPEN_SHIFT, [this.deviceId]);
    if (!shift) throw new StoreError("no_shift");
    return shift.id;
  }
  /** Says the name of the customer. */
  private async check(input: OrderInput): Promise<string | undefined> {
    if (Object.keys(checkOrder(input)).length) throw new StoreError("invalid");
    if (!input.customerId) return undefined;
    const [customer] = await this.driver.all<{ name: string }>(`SELECT name FROM customers WHERE id = ? AND deleted_at IS NULL`, [input.customerId]);
    if (!customer) throw new StoreError("not_found");
    return customer.name;
  }
  private details = ({ kind, customerId, day, place, note }: OrderInput): SqlValue[] => [kind, customerId, day, kind === "order" ? cleanText(place) : "", cleanNote(note)];

  /** Keeps the products aside. Of a combo, what it is made of. */
  private async reserve(id: string, lines: ReadonlyArray<Pick<ChargeLine, "productId" | "quantity" | "units">>): Promise<Statement[]> {
    const parts = await this.combos.parts([...new Set(lines.flatMap((line) => line.productId ?? []))]);
    const all = new Map<string, number>();
    for (const { productId, quantity, units } of lines) {
      if (!productId) continue;
      for (const item of parts.get(productId) ?? [{ productId, quantity: units }]) {
        const amount = stockQuantity(quantity, item.quantity);
        if (amount === null) throw new StoreError("invalid");
        if (amount) all.set(item.productId, (all.get(item.productId) ?? 0) + amount);
      }
    }
    return [...all].map(([productId, quantity]) => ({ sql: `INSERT INTO reservations (order_id, product_id, quantity) VALUES (?, ?, ?)`, params: [id, productId, quantity] }));
  }
  private free = (id: string): Statement => ({ sql: `DELETE FROM reservations WHERE order_id = ?`, params: [id] });

  private back({ id, method, currency, exchangeRate, amount, base }: OrderPayment, orderId: string, shift: string, now: string): Statement {
    return insertRow("order_payments", {
      id: crypto.randomUUID(), order_id: orderId, shift_id: shift, kind: "back", back_of: id, method, currency, exchange_rate: exchangeRate, amount, base_amount: base, reference: "",
    }, now, this.deviceId);
  }
}
