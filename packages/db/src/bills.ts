import {
  checkSupplier, cleanText, dayInMonth, daysBetween, inBase, isBillTotal, isDay, isExpenseCategory, lineStock, monthOf, monthsToWrite, payCurrencies, QUANTITY_SCALE,
  RATE_SCALE, rateOf, searchText, settledBy, SOON_DAYS, SOURCES, unitCost,
  type BillKind, type Business, type Minor, type Money, type PurchaseLineInput, type Source, type Supplier, type SupplierInput, type Unit,
} from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { escapeLike, expiryRow, forgetCounted, insertRow, moveStock, OPEN_SHIFT, saveOnce, settleExpiry, startTracking, stockOf } from "./rows.ts";

/** Where a purchase that is not finished yet waits, so closing the program does not lose it. */
export const PURCHASE_DRAFT = "purchase_draft";

export interface PaymentInput extends Money {
  source: Source;
}
interface BillInput {
  supplierId: string | null;
  note: string;
  /** The number printed on the invoice. */
  document: string;
  /** When it happened. */
  at: string;
  /** Last day to pay what is left. */
  dueDay: string | null;
  currency: string;
  /** What is paid right now. The rest is owed. */
  payment: PaymentInput | null;
}
export interface PurchaseInput extends BillInput {
  lines: PurchaseLineInput[];
}
export interface ExpenseInput extends BillInput {
  category: string;
  total: Minor;
  /** Remembers it every month from this one on, or answers a reminder. */
  repeat?: { day: number } | { id: string; month: string } | null;
}
export interface Bill {
  id: string;
  kind: BillKind;
  supplierId: string | null;
  supplier: string | null;
  /** Of an expense: one of the usual ones, or the id of an added one. */
  category: string | null;
  note: string;
  document: string;
  at: string;
  dueDay: string | null;
  currency: string;
  total: Minor;
  baseCurrency: string;
  baseTotal: Minor;
  /** In its own currency. Zero when it is paid or cancelled. */
  owed: Minor;
  cancelled: boolean;
}
export interface BillLine {
  id: string;
  productId: string;
  name: string;
  unit: Unit;
  presentationName: string | null;
  quantity: number;
  stockQuantity: number;
  total: Minor;
  cost: Minor | null;
  costBefore: Minor;
}
export interface BillPayment extends PaymentInput {
  id: string;
  settled: Minor;
  at: string;
  /** Paid from the drawer that is open now, so undoing it can put the money back there. */
  isOpenShift: boolean;
  undoneAt: string | null;
}
export interface BillDetail extends Bill {
  lines: BillLine[];
  payments: BillPayment[];
  by: string | null;
  writtenAt: string;
  cancelledAt: string | null;
  cancelNote: string | null;
}
export interface BillQuery {
  kind?: BillKind;
  supplierId?: string;
  /** Only what is not paid, starting with what is due first. */
  owed?: boolean;
  limit: number;
}
export interface Owed {
  totals: Money[];
  /** How many are already late, and how many are due in a few days. */
  late: number;
  soon: number;
}
/** What was paid for a product, to compare suppliers. */
export interface PurchasePrice {
  billId: string;
  at: string;
  supplier: string | null;
  quantity: number;
  /** Of one unit, in the main currency. */
  cost: Minor;
}
/** A product that costs more than before. */
export interface CostChange {
  productId: string;
  before: Minor;
  now: Minor;
}
export interface Recurring {
  id: string;
  supplierId: string | null;
  category: string;
  note: string;
  currency: string;
  amount: Minor;
  day: number;
  since: string;
}
export interface Reminder extends Recurring {
  month: string;
  /** The day it was for. */
  dueOn: string;
}
export interface Category {
  id: string;
  name: string;
}

const BILLS = `SELECT b.id, b.kind, b.supplier_id AS supplierId, s.name AS supplier, b.category, b.note, b.document, b.at, b.due_day AS dueDay, b.currency, b.total,
  b.base_currency AS baseCurrency, b.base_total AS baseTotal, t.owed, t.cancelled
  FROM bills b JOIN bill_state t ON t.id = b.id LEFT JOIN suppliers s ON s.id = b.supplier_id`;
const RECURRING = `SELECT id, supplier_id AS supplierId, category, note, currency, amount, day, since FROM recurring_expenses WHERE deleted_at IS NULL`;

type BillRow = Omit<Bill, "cancelled"> & { cancelled: number };
const toBill = (row: BillRow): Bill => ({ ...row, cancelled: row.cancelled === 1 });

/** Purchases, expenses and what is owed. Records are added and never changed: a mistake is undone with another one. */
export class Bills {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly access: Access;
  private readonly business: () => Promise<Business | null>;

  constructor(driver: SqlDriver, deviceId: string, access: Access, business: () => Promise<Business | null>) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
    this.business = business;
  }

  // Suppliers

  async suppliers(text = ""): Promise<Supplier[]> {
    this.access.need("costs");
    const words = searchText(text).split(" ").filter(Boolean);
    return this.driver.all<Supplier>(
      `SELECT id, name, phone, notes FROM suppliers WHERE deleted_at IS NULL${words.map(() => ` AND name_search LIKE ? ESCAPE '\\'`).join("")} ORDER BY name_search, id`,
      words.map((word) => `%${escapeLike(word)}%`));
  }

  async saveSupplier(input: SupplierInput, id?: string): Promise<Supplier> {
    const by = this.access.need("costs");
    if (Object.keys(checkSupplier(input)).length) throw new StoreError("invalid");
    const saved: Supplier = { id: id ?? crypto.randomUUID(), name: cleanText(input.name), phone: cleanText(input.phone), notes: cleanText(input.notes) };
    const values = { name: saved.name, name_search: searchText(saved.name), phone: saved.phone, notes: saved.notes };
    const now = this.now();
    await this.driver.batch([
      id ? this.change("suppliers", id, values, now) : insertRow("suppliers", { id: saved.id, ...values }, now, this.deviceId),
      this.access.log(id ? "supplier_changed" : "supplier_new", saved.id, { name: saved.name }, by, now),
    ]);
    return saved;
  }

  /** Its purchases stay. It cannot go while something is owed to it. */
  async removeSupplier(id: string): Promise<void> {
    const by = this.access.need("costs");
    const [supplier] = await this.driver.all<{ name: string }>(`SELECT name FROM suppliers WHERE id = ? AND deleted_at IS NULL`, [id]);
    if (!supplier) throw new StoreError("not_found");
    if ((await this.list({ supplierId: id, owed: true, limit: 1 })).length) throw new StoreError("supplier_owed");
    const now = this.now();
    await this.driver.batch([
      this.change("suppliers", id, { deleted_at: now }, now),
      { sql: `UPDATE recurring_expenses SET supplier_id = NULL WHERE supplier_id = ?`, params: [id] },
      this.access.log("supplier_removed", id, supplier, by, now),
    ]);
  }

  // Kinds of expense added by the owner. Anybody who can write an expense sees them.

  categories(): Promise<Category[]> {
    return this.driver.all<Category>(`SELECT id, name FROM expense_categories WHERE deleted_at IS NULL ORDER BY created_at, id`);
  }
  /** Also the removed ones, because older expenses still use them. */
  async categoryNames(): Promise<Map<string, string>> {
    return new Map((await this.driver.all<Category>(`SELECT id, name FROM expense_categories`)).map(({ id, name }) => [id, name]));
  }
  async saveCategory(name: string): Promise<string> {
    const by = this.access.need("costs");
    const clean = cleanText(name);
    if (!clean || clean.length > 40) throw new StoreError("invalid");
    const same = (await this.categories()).find((one) => searchText(one.name) === searchText(clean));
    if (same) return same.id;
    const id = crypto.randomUUID();
    const now = this.now();
    await this.driver.batch([insertRow("expense_categories", { id, name: clean }, now, this.deviceId), this.access.log("expenses_changed", id, { name: clean }, by, now)]);
    return id;
  }
  async removeCategory(id: string): Promise<void> {
    const by = this.access.need("costs");
    const now = this.now();
    await this.driver.batch([this.change("expense_categories", id, { deleted_at: now }, now), this.access.log("expenses_changed", id, {}, by, now)]);
  }

  // Writing them down

  /** Saves the goods, their cost, the stock and what was paid: everything or nothing. Gives back what went up. */
  async savePurchase(id: string, input: PurchaseInput): Promise<CostChange[]> {
    const by = this.authorize(input.payment);
    await this.once("bills", id, async () => {
      const business = await this.needBusiness();
      const products = await this.driver.all<{ id: string; name: string; tracked: number; combo: number }>(
        `SELECT id, name, tracked, EXISTS (SELECT 1 FROM combo_items c WHERE c.combo_id = products.id) AS combo FROM products WHERE deleted_at IS NULL AND id IN (${input.lines.map(() => "?").join(", ")})`, input.lines.map((line) => line.productId));
      const presentations = await this.driver.all<{ id: string; productId: string; name: string; units: number }>(
        `SELECT id, product_id AS productId, name, units FROM product_presentations WHERE deleted_at IS NULL AND product_id IN (${products.map(() => "?").join(", ")})`, products.map((one) => one.id));
      if (!input.lines.length) throw new StoreError("invalid");
      const lines = input.lines.map((line) => {
        const product = products.find((one) => one.id === line.productId);
        const presentation = line.presentationId === null ? null : presentations.find((one) => one.id === line.presentationId && one.productId === line.productId);
        if (!product || presentation === undefined) throw new StoreError("not_found");
        const stock = lineStock(line.quantity, presentation?.units ?? QUANTITY_SCALE);
        if (stock === null || !isBillTotal(line.total) || product.combo || (line.expires && !isDay(line.expires))) throw new StoreError("invalid");
        return { ...line, product, presentation, stock };
      });
      const total = lines.reduce((sum, line) => sum + line.total, 0);
      const now = this.now();
      const start = await this.start(id, "purchase", input, total, business, now);
      // The same product can come in boxes and loose, or with some units as a gift: all of it has one cost.
      const costs = new Map(products.map(({ id: productId }) => {
        const same = lines.filter((line) => line.productId === productId);
        const paid = same.reduce((sum, line) => sum + line.total, 0);
        const cost = unitCost(paid, same.reduce((sum, line) => sum + line.stock, 0), input.currency, business);
        if (paid > 0 && cost === null) throw new StoreError("invalid");
        return [productId, cost];
      }));
      const starting = products.filter((one) => !one.tracked && lines.some((line) => line.productId === one.id && line.startStock));
      return [
        ...start,
        ...lines.map((line, position): Statement => ({
          sql: `INSERT INTO purchase_lines (id, bill_id, position, product_id, name, presentation_id, presentation_name, quantity, stock_quantity, total, cost_before, cost, created_at, updated_at, device_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT cost FROM products WHERE id = ?), ?, ?, ?, ?)`,
          params: [line.id, id, position, line.productId, line.product.name, line.presentationId, line.presentation?.name ?? null, line.quantity, line.stock, line.total,
            line.productId, costs.get(line.productId) ?? null, now, now, this.deviceId],
        })),
        // An old invoice written down late does not replace a newer cost.
        ...[...costs].filter(([, cost]) => cost !== null).map(([productId, cost]): Statement => ({
          sql: `UPDATE products SET cost = ?, updated_at = ?, device_id = ? WHERE id = ? AND NOT EXISTS (
            SELECT 1 FROM purchase_lines l JOIN bills b ON b.id = l.bill_id WHERE l.product_id = products.id AND l.cost IS NOT NULL AND b.at > ? AND b.id NOT IN (SELECT bill_id FROM bill_cancellations))`,
          params: [cost, now, this.deviceId, productId, input.at],
        })),
        ...starting.flatMap(({ id: productId }) => [
          moveStock({ productId, kind: "initial", quantity: { sql: `? - ${stockOf("p.id")}`, params: [0] } }, crypto.randomUUID(), now, this.deviceId),
          forgetCounted(productId, true),
          startTracking(productId, now, this.deviceId),
        ]),
        ...lines.map((line) => moveStock({ productId: line.productId, kind: "purchase", purchaseLineId: line.id, quantity: { sql: "?", params: [line.stock] } }, crypto.randomUUID(), now, this.deviceId)),
        ...lines.flatMap((line) => (line.expires ? [expiryRow({ productId: line.productId, day: line.expires, quantity: line.stock, purchaseLineId: line.id }, now, this.deviceId), settleExpiry(line.productId)] : [])),
        ...(await this.pay(id, crypto.randomUUID(), input.payment, { currency: input.currency, owed: total, rate: rateOf(input.currency, business) }, business, await this.about(input), "supplier", now)),
        { sql: `DELETE FROM local_meta WHERE key = ?`, params: [`pref_${PURCHASE_DRAFT}`] },
        this.access.log("purchase", id, { name: await this.about(input), amount: total, currency: input.currency }, by, now),
      ];
    });
    return this.driver.all<CostChange>(
      `SELECT l.product_id AS productId, l.cost_before AS before, l.cost AS now FROM purchase_lines l JOIN products p ON p.id = l.product_id
        WHERE l.bill_id = ? AND l.cost_before > 0 AND l.cost > l.cost_before AND p.cost = l.cost AND p.deleted_at IS NULL GROUP BY l.product_id ORDER BY MIN(l.position)`, [id]);
  }

  async saveExpense(id: string, input: ExpenseInput): Promise<void> {
    const { payment, repeat } = input;
    const isAllFromDrawer = payment?.source === "drawer" && payment.currency === input.currency && payment.amount === input.total && !repeat;
    // Who can take money out of the drawer can say it was for an expense.
    const by = isAllFromDrawer && !this.access.can("costs") ? this.access.need("cash_out") : this.authorize(payment);
    if (!isBillTotal(input.total) || input.total === 0) throw new StoreError("invalid");
    if (repeat && "day" in repeat && !(Number.isSafeInteger(repeat.day) && repeat.day >= 1 && repeat.day <= 31)) throw new StoreError("invalid");
    await this.once("bills", id, async () => {
      if (!isExpenseCategory(input.category) && !(await this.categoryNames()).has(input.category)) throw new StoreError("invalid");
      const business = await this.needBusiness();
      const now = this.now();
      const about = await this.about(input);
      return [
        ...(await this.start(id, "expense", input, input.total, business, now)),
        ...(await this.pay(id, crypto.randomUUID(), payment, { currency: input.currency, owed: input.total, rate: rateOf(input.currency, business) }, business, about, "expense", now)),
        ...this.repeat(id, input, now),
        this.access.log("expense", id, { name: about, amount: input.total, currency: input.currency }, by, now),
      ];
    });
  }

  /** Pays all or part of what is owed. */
  async addPayment(id: string, billId: string, payment: PaymentInput): Promise<void> {
    const by = this.authorize(payment);
    await this.once("bill_payments", id, async () => {
      const [bill, business] = await Promise.all([this.need(billId), this.needBusiness()]);
      const [saved] = await this.driver.all<{ rate: number }>(`SELECT exchange_rate AS rate FROM bills WHERE id = ?`, [billId]);
      const now = this.now();
      return [
        ...(await this.pay(billId, id, payment, { ...bill, rate: saved!.rate }, business, await this.about(bill), bill.kind === "purchase" ? "supplier" : "expense", now)),
        this.access.log("bill_paid", billId, { name: await this.about(bill), amount: payment.amount, currency: payment.currency }, by, now),
      ];
    });
  }

  // Undoing

  /** The bill is owed again. With `toDrawer`, the money that came out of the drawer is put back in the open one. */
  async undoPayment(paymentId: string, toDrawer: boolean): Promise<void> {
    const by = this.access.need("bill_cancel");
    await saveOnce(this.driver, `SELECT 1 FROM bill_payment_voids WHERE payment_id = ?`, paymentId, async () => {
      const [found] = await this.driver.all<{ billId: string }>(`SELECT bill_id AS billId FROM bill_payments WHERE id = ?`, [paymentId]);
      if (!found) throw new StoreError("not_found");
      const bill = await this.need(found.billId);
      const payment = (await this.payments(bill.id)).find((one) => one.id === paymentId)!;
      const now = this.now();
      const name = await this.about(bill);
      return [
        ...(await this.undo([payment], toDrawer, name, now)),
        this.access.log("payment_undone", bill.id, { name, amount: payment.amount, currency: payment.currency }, by, now),
      ];
    });
  }

  /** Takes back the whole bill: its payments, its goods and the cost it left. */
  async cancel(billId: string, toDrawer: boolean, note = ""): Promise<void> {
    const by = this.access.need("bill_cancel");
    if (cleanText(note).length > 200) throw new StoreError("invalid");
    await saveOnce(this.driver, `SELECT 1 FROM bill_cancellations WHERE bill_id = ?`, billId, async () => {
      const [bill, business, payments, lines, moved] = await Promise.all([
        this.need(billId), this.needBusiness(), this.payments(billId), this.lines(billId),
        this.driver.all<{ lineId: string; productId: string; quantity: number }>(`SELECT m.purchase_line_id AS lineId, m.product_id AS productId, m.quantity
          FROM purchase_lines l JOIN stock_movements m ON m.purchase_line_id = l.id AND m.kind = 'purchase' WHERE l.bill_id = ?`, [billId]),
      ]);
      const now = this.now();
      const name = await this.about(bill);
      const costs = bill.baseCurrency !== business.baseCurrency ? [] : await Promise.all([...new Set(lines.map((line) => line.productId))].map((productId) => this.costWithout(billId, productId)));
      return [
        ...(await this.undo(payments.filter((one) => !one.undoneAt), toDrawer, name, now)),
        insertRow("bill_cancellations", { bill_id: billId, note: cleanText(note) }, now, this.deviceId),
        // Its dates go with it.
        { sql: `UPDATE expiry_dates SET remaining = 0, updated_at = ?, device_id = ? WHERE remaining > 0 AND purchase_line_id IN (SELECT id FROM purchase_lines WHERE bill_id = ?)`, params: [now, this.deviceId, billId] },
        ...moved.map(({ lineId, productId, quantity }) => moveStock({ productId, kind: "unpurchase", purchaseLineId: lineId, quantity: { sql: "-?", params: [quantity] } }, crypto.randomUUID(), now, this.deviceId)),
        ...costs.flatMap((one) => (one ? [{
          sql: `UPDATE products SET cost = ?, updated_at = ?, device_id = ? WHERE id = ? AND cost = ?`, params: [one.back, now, this.deviceId, one.productId, one.set],
        }] : [])),
        { sql: `DELETE FROM recurring_done WHERE bill_id = ?`, params: [billId] },
        this.access.log("bill_cancelled", billId, { name, amount: bill.total, currency: bill.currency }, by, now),
      ];
    });
  }

  // Reading them

  /** Newest first, or what is due first when asking for what is owed. */
  async list({ kind, supplierId, owed, limit }: BillQuery): Promise<Bill[]> {
    this.access.need("costs");
    const params: SqlValue[] = [...(kind ? [kind] : []), ...(supplierId ? [supplierId] : []), limit];
    const rows = await this.driver.all<BillRow>(`${BILLS} WHERE 1 = 1${kind ? " AND b.kind = ?" : ""}${supplierId ? " AND b.supplier_id = ?" : ""}${owed ? " AND t.owed > 0" : ""}
      ORDER BY ${owed ? "b.due_day IS NULL, b.due_day, b.at, b.rowid" : "b.at DESC, b.rowid DESC"} LIMIT ?`, params);
    return rows.map(toBill);
  }

  async get(id: string): Promise<BillDetail | null> {
    this.access.need("costs");
    const [row] = await this.driver.all<BillRow & Pick<BillDetail, "by" | "writtenAt" | "cancelledAt" | "cancelNote">>(
      `SELECT d.*, w.created_at AS writtenAt, c.created_at AS cancelledAt, c.note AS cancelNote,
        (SELECT u.name FROM activity a JOIN users u ON u.id = a.user_id WHERE a.subject_id = d.id AND a.kind IN ('purchase', 'expense') LIMIT 1) AS by
        FROM (${BILLS} WHERE b.id = ?) d JOIN bills w ON w.id = d.id LEFT JOIN bill_cancellations c ON c.bill_id = d.id`, [id]);
    if (!row) return null;
    const [lines, payments] = await Promise.all([this.lines(id), this.payments(id)]);
    return { ...toBill(row), by: row.by, writtenAt: row.writtenAt, cancelledAt: row.cancelledAt, cancelNote: row.cancelNote, lines, payments };
  }

  /** What the shop owes, and how urgent it is. `today` is the day of this device. */
  async owed(today: string, supplierId?: string): Promise<Owed> {
    const rows = await this.list({ owed: true, supplierId, limit: -1 });
    const totals = new Map<string, number>();
    for (const { currency, owed } of rows) totals.set(currency, (totals.get(currency) ?? 0) + owed);
    const days = rows.flatMap(({ dueDay }) => (dueDay ? [daysBetween(today, dueDay)] : []));
    return {
      totals: [...totals].map(([currency, amount]) => ({ currency, amount })),
      late: days.filter((left) => left < 0).length, soon: days.filter((left) => left >= 0 && left <= SOON_DAYS).length,
    };
  }

  /** Who sold a product and for how much. Newest first. */
  async prices(productId: string, limit: number): Promise<PurchasePrice[]> {
    this.access.need("costs");
    return this.driver.all<PurchasePrice>(
      `SELECT b.id AS billId, b.at, s.name AS supplier, SUM(l.stock_quantity) AS quantity, l.cost
        FROM purchase_lines l JOIN bills b ON b.id = l.bill_id LEFT JOIN suppliers s ON s.id = b.supplier_id
        WHERE l.product_id = ? AND l.cost IS NOT NULL AND b.base_currency = (SELECT base_currency FROM business WHERE deleted_at IS NULL LIMIT 1)
          AND b.id NOT IN (SELECT bill_id FROM bill_cancellations) GROUP BY b.id ORDER BY b.at DESC, b.rowid DESC LIMIT ?`, [productId, limit]);
  }

  // Expenses that repeat

  async recurring(): Promise<Recurring[]> {
    this.access.need("costs");
    return this.driver.all<Recurring>(`${RECURRING} ORDER BY day, created_at`);
  }
  /** The ones nobody wrote down yet, up to today. */
  async reminders(today: string): Promise<Reminder[]> {
    const [all, done] = await Promise.all([this.recurring(), this.driver.all<{ id: string; month: string }>(`SELECT recurring_id AS id, month FROM recurring_done`)]);
    return all.flatMap((one) => monthsToWrite(one, done.filter(({ id }) => id === one.id).map(({ month }) => month), today)
      .map((month) => ({ ...one, month, dueOn: dayInMonth(month, one.day) }))).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  }
  /** That month there was nothing to pay. */
  async skipReminder(id: string, month: string): Promise<void> {
    const by = this.access.need("costs");
    const now = this.now();
    await this.driver.batch([
      { sql: `INSERT OR IGNORE INTO recurring_done (recurring_id, month, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?)`, params: [id, month, now, now, this.deviceId] },
      this.access.log("expenses_changed", id, {}, by, now),
    ]);
  }
  /** Stops reminding. What was written down stays. */
  async stopRecurring(id: string): Promise<void> {
    const by = this.access.need("costs");
    const now = this.now();
    await this.driver.batch([this.change("recurring_expenses", id, { deleted_at: now }, now), this.access.log("expenses_changed", id, {}, by, now)]);
  }

  // Helpers

  /** Gives back the owner who approved it. An owner who lets somebody write a purchase also lets them pay it. */
  private authorize(payment: PaymentInput | null): string | null {
    const by = this.access.need("costs");
    return payment?.source === "drawer" && !by ? this.access.need("cash_out") : by;
  }

  private async start(id: string, kind: BillKind, input: BillInput & { category?: string }, total: Minor, business: Business, now: string): Promise<Statement[]> {
    const { supplierId, at, dueDay, currency, payment } = input;
    const inUse = currency === business.baseCurrency || (currency === business.secondCurrency && business.exchangeRate !== null);
    const note = cleanText(input.note);
    const document = cleanText(input.document);
    if (!inUse || !isBillTotal(total) || note.length > 200 || document.length > 60) throw new StoreError("invalid");
    if (Number.isNaN(Date.parse(at)) || new Date(at).toISOString() !== at || (dueDay !== null && !isDay(dueDay))) throw new StoreError("invalid");
    const known = supplierId ? await this.driver.all(`SELECT 1 FROM suppliers WHERE id = ? AND deleted_at IS NULL`, [supplierId]) : [];
    if (supplierId && !known.length) throw new StoreError("not_found");
    const base = inBase(total, currency, business);
    const settled = payment ? settledBy(total, currency, payment, business) : 0;
    // Goods owed to nobody could never be paid.
    if (base === null || settled === null || (kind === "purchase" && settled < total && !supplierId)) throw new StoreError("invalid");
    return [insertRow("bills", {
      id, kind, supplier_id: supplierId, category: input.category ?? null, note, document, at, due_day: settled < total ? dueDay : null,
      currency, exchange_rate: rateOf(currency, business), total, base_currency: business.baseCurrency, base_total: base,
    }, now, this.deviceId)];
  }

  private async pay(billId: string, id: string, payment: PaymentInput | null, bill: { currency: string; owed: Minor; rate: number }, business: Business, about: string, reason: "supplier" | "expense", now: string): Promise<Statement[]> {
    if (!payment) return [];
    const { source, currency, amount } = payment;
    if (!SOURCES.includes(source) || !payCurrencies(bill.currency, business).includes(currency)) throw new StoreError("invalid");
    const settled = settledBy(bill.owed, bill.currency, payment, business);
    if (settled === null) throw new StoreError(bill.owed > 0 ? "invalid" : "bill_changed");
    const out = source === "drawer" ? await this.movement("out", reason, about, { currency, amount }, now) : null;
    const isKnown = currency === business.baseCurrency || currency === business.secondCurrency;
    return [...(out ? [out.row] : []), insertRow("bill_payments", {
      id, bill_id: billId, source, movement_id: out?.id ?? null, currency, exchange_rate: isKnown ? rateOf(currency, business) : bill.rate || RATE_SCALE, amount, settled,
    }, now, this.deviceId)];
  }

  private async undo(payments: readonly BillPayment[], toDrawer: boolean, about: string, now: string): Promise<Statement[]> {
    const rows = await Promise.all(payments.map(async ({ id, source, currency, amount }) => {
      const back = toDrawer && source === "drawer" ? await this.movement("in", "undo", about, { currency, amount }, now) : null;
      return [...(back ? [back.row] : []), insertRow("bill_payment_voids", { payment_id: id, movement_id: back?.id ?? null }, now, this.deviceId)];
    }));
    return rows.flat();
  }

  private async movement(kind: "in" | "out", reason: string, note: string, { currency, amount }: Money, now: string): Promise<{ id: string; row: Statement }> {
    const [shift] = await this.driver.all<{ id: string }>(OPEN_SHIFT, [this.deviceId]);
    if (!shift) throw new StoreError("no_shift");
    const id = crypto.randomUUID();
    return { id, row: insertRow("cash_movements", { id, shift_id: shift.id, kind, reason, note: note.slice(0, 200), currency, amount }, now, this.deviceId) };
  }

  /** The cost a product goes back to without one purchase: the newest of the others, or what it cost before. Null when there is nothing to put back. */
  private async costWithout(billId: string, productId: string): Promise<{ productId: string; set: Minor; back: Minor } | null> {
    const rows = await this.driver.all<{ billId: string; cost: Minor; before: Minor; cancelled: number; base: string }>(
      `SELECT b.id AS billId, l.cost, l.cost_before AS before, c.bill_id IS NOT NULL AS cancelled, b.base_currency AS base
        FROM purchase_lines l JOIN bills b ON b.id = l.bill_id LEFT JOIN bill_cancellations c ON c.bill_id = b.id
        WHERE l.product_id = ? AND l.cost IS NOT NULL GROUP BY b.id ORDER BY b.at DESC, b.rowid DESC`, [productId]);
    const mine = rows.find((row) => row.billId === billId);
    if (!mine) return null;
    const other = rows.find((row) => row.billId !== billId && !row.cancelled && row.base === mine.base);
    let back = other?.cost ?? mine.before;
    // What it cost before may be from another purchase that was cancelled too.
    const undone = rows.filter((row) => row.cancelled);
    for (let n = undone.findIndex((row) => row.cost === back); !other && n >= 0; n = undone.findIndex((row) => row.cost === back)) back = undone.splice(n, 1)[0]!.before;
    return { productId, set: mine.cost, back };
  }

  private repeat(billId: string, input: ExpenseInput, now: string): Statement[] {
    const { repeat, supplierId, category, currency, total } = input;
    if (!repeat) return [];
    const values = { supplier_id: supplierId, category, note: cleanText(input.note), currency, amount: total };
    // The month is the one of this device, not the one of the saved moment.
    const at = new Date(input.at);
    const month = "month" in repeat ? repeat.month : monthOf(`${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`);
    const id = "id" in repeat ? repeat.id : crypto.randomUUID();
    return [
      "id" in repeat ? this.change("recurring_expenses", id, values, now) : insertRow("recurring_expenses", { id, ...values, day: repeat.day, since: month }, now, this.deviceId),
      { sql: `DELETE FROM recurring_done WHERE recurring_id = ? AND month = ? AND bill_id IS NULL`, params: [id, month] },
      insertRow("recurring_done", { recurring_id: id, month, bill_id: billId }, now, this.deviceId),
    ];
  }

  /** What helps to recognize it in a list: who it was for, or what it was. */
  private async about({ supplierId, note, category }: { supplierId: string | null; note: string; category?: string | null }): Promise<string> {
    const [supplier] = supplierId ? await this.driver.all<{ name: string }>(`SELECT name FROM suppliers WHERE id = ?`, [supplierId]) : [];
    const added = category && !isExpenseCategory(category) ? (await this.categoryNames()).get(category) : undefined;
    return cleanText(note) || supplier?.name || added || "";
  }

  private async need(id: string): Promise<Bill> {
    const [row] = await this.driver.all<BillRow>(`${BILLS} WHERE b.id = ?`, [id]);
    if (!row) throw new StoreError("not_found");
    if (row.cancelled) throw new StoreError("bill_changed");
    return toBill(row);
  }

  private lines(billId: string): Promise<BillLine[]> {
    return this.driver.all<BillLine>(`SELECT l.id, l.product_id AS productId, l.name, p.unit, l.presentation_name AS presentationName, l.quantity, l.stock_quantity AS stockQuantity, l.total, l.cost, l.cost_before AS costBefore
      FROM purchase_lines l JOIN products p ON p.id = l.product_id WHERE l.bill_id = ? ORDER BY l.position`, [billId]);
  }

  private async payments(billId: string): Promise<BillPayment[]> {
    const rows = await this.driver.all<Omit<BillPayment, "isOpenShift"> & { isOpenShift: number }>(
      `SELECT p.id, p.source, p.currency, p.amount, p.settled, p.created_at AS at, v.created_at AS undoneAt, COALESCE(m.shift_id = (${OPEN_SHIFT}), 0) AS isOpenShift
        FROM bill_payments p LEFT JOIN bill_payment_voids v ON v.payment_id = p.id LEFT JOIN cash_movements m ON m.id = p.movement_id WHERE p.bill_id = ? ORDER BY p.created_at, p.rowid`, [this.deviceId, billId]);
    return rows.map((row) => ({ ...row, isOpenShift: row.isOpenShift === 1 }));
  }

  private change(table: string, id: string, values: Record<string, SqlValue>, now: string): Statement {
    const row = { ...values, updated_at: now, device_id: this.deviceId };
    return { sql: `UPDATE ${table} SET ${Object.keys(row).map((name) => `${name} = ?`).join(", ")} WHERE id = ? AND deleted_at IS NULL`, params: [...Object.values(row), id] };
  }

  private async needBusiness(): Promise<Business> {
    const business = await this.business();
    if (!business) throw new StoreError("not_found");
    return business;
  }

  private once(table: "bills" | "bill_payments", id: string, build: () => Promise<Statement[]>): Promise<void> {
    return saveOnce(this.driver, `SELECT 1 FROM ${table} WHERE id = ?`, id, build);
  }

  private now(): string {
    return new Date().toISOString();
  }
}
