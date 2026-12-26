import {
  checkStockMove, cleanText, isDay, isStockAmount, type Minor, type StockKind, type StockMoveInput, type Unit, type WasteReason,
} from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { expiryRow, forgetCounted, insertRow, marks, moveStock, reservedOf, saveOnce, settleExpiry, startTracking, stockOf } from "./rows.ts";

export interface StockMovement {
  id: string;
  productId: string;
  name: string;
  unit: Unit;
  kind: StockKind;
  reason: WasteReason | null;
  note: string;
  /** Positive when it came in. */
  quantity: number;
  createdAt: string;
  saleNumber: number | null;
  /** Of a purchase. */
  supplier: string | null;
  by: string | null;
}
export interface StockCount {
  id: string;
  startedAt: string;
  categoryId: string | null;
  categoryName: string | null;
  includeNew: boolean;
  total: number;
  counted: number;
}
export interface CountItem {
  productId: string;
  name: string;
  code: string | null;
  unit: Unit;
  /** Null until it is counted. */
  counted: number | null;
}
export interface CountDifference {
  productId: string;
  name: string;
  unit: Unit;
  counted: number;
  expected: number;
  cost: Minor;
}
export interface CountQuery {
  text?: string;
  pending?: boolean;
  limit: number;
}

const MOVEMENTS = `SELECT m.id, m.product_id AS productId, p.name, p.unit, m.kind, m.reason, m.note, m.quantity, m.created_at AS createdAt, s.number AS saleNumber, w.name AS supplier,
  (SELECT u.name FROM activity a JOIN users u ON u.id = a.user_id WHERE a.subject_id = COALESCE(l.sale_id, q.bill_id, m.id)
    AND (COALESCE(l.id, q.id) IS NULL OR (a.created_at = m.created_at AND a.kind <> 'discount')) LIMIT 1) AS by
  FROM stock_movements m JOIN products p ON p.id = m.product_id
  LEFT JOIN refund_lines r ON r.id = m.refund_line_id LEFT JOIN sale_line_parts c ON c.id = m.sale_part_id LEFT JOIN sale_lines l ON l.id = COALESCE(m.sale_line_id, r.sale_line_id, c.sale_line_id) LEFT JOIN sales s ON s.id = l.sale_id
  LEFT JOIN purchase_lines q ON q.id = m.purchase_line_id LEFT JOIN bills b ON b.id = q.bill_id LEFT JOIN suppliers w ON w.id = b.supplier_id`;

/** Products of a count: the category it is for and, if asked, the ones without stock yet. What was counted never drops out. */
const IN_COUNT = `FROM stock_counts c JOIN products p ON p.deleted_at IS NULL
  LEFT JOIN stock_count_items i ON i.count_id = c.id AND i.product_id = p.id
  WHERE c.id = ? AND (i.product_id IS NOT NULL OR ((c.category_id IS NULL OR p.category_id = c.category_id) AND (p.tracked = 1 OR (c.include_new = 1 AND NOT EXISTS (SELECT 1 FROM combo_items x WHERE x.combo_id = p.id)))))`;

export class Stock {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly access: Access;
  private readonly filter: (text: string) => { sql: string; params: SqlValue[] };

  constructor(driver: SqlDriver, deviceId: string, access: Access, filter: (text: string) => { sql: string; params: SqlValue[] }) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
    this.filter = filter;
  }

  /** What there is of each tracked product. The others are left out. */
  async levels(productIds: readonly string[]): Promise<Map<string, number>> {
    if (!productIds.length) return new Map();
    const rows = await this.driver.all<{ id: string; stock: number }>(
      `SELECT p.id, ${stockOf("p.id")} AS stock FROM products p WHERE p.tracked = 1 AND p.id IN (${productIds.map(() => "?").join(", ")})`, [...productIds]);
    return new Map(rows.map((row) => [row.id, row.stock]));
  }

  /** The same without what is kept aside for somebody: what can be sold. */
  async available(productIds: readonly string[]): Promise<Map<string, number>> {
    if (!productIds.length) return new Map();
    const rows = await this.driver.all<{ id: string; stock: number }>(`SELECT p.id, ${stockOf("p.id")} - ${reservedOf("p.id")} AS stock FROM products p WHERE p.tracked = 1 AND p.id IN (${marks(productIds)})`, [...productIds]);
    return new Map(rows.map((row) => [row.id, row.stock]));
  }

  async move(id: string, input: StockMoveInput): Promise<void> {
    const by = this.access.need("stock");
    if (Object.keys(checkStockMove(input)).length || (input.expires && (input.kind !== "received" || !isDay(input.expires)))) throw new StoreError("invalid");
    await this.once(id, async () => {
      if (!(await this.levels([input.productId])).size) throw new StoreError("not_found");
      return [moveStock({
        productId: input.productId, kind: input.kind, reason: input.reason, note: cleanText(input.note),
        quantity: { sql: input.kind === "received" ? "?" : "-?", params: [input.quantity] },
      }, id, this.now(), this.deviceId), ...this.dated(input.productId, input.expires, input.quantity), await this.log(id, input.productId, input.kind, input.quantity, by)];
    });
  }

  /**
   * Leaves the stock at `amount`, writing down the difference. A product that had no stock starts to have it.
   * With no difference there is nothing to write.
   */
  async set(id: string, productId: string, amount: number, note = "", expires: string | null = null): Promise<void> {
    const by = this.access.need("stock");
    if (!isStockAmount(amount) || (expires && !isDay(expires)) || cleanText(note).length > 200) throw new StoreError("invalid");
    await this.once(id, async () => {
      const kind = (await this.levels([productId])).size ? "adjust" : "initial";
      const now = this.now();
      return [
        moveStock({ productId, kind, note: cleanText(note), quantity: { sql: `? - ${stockOf("p.id")}`, params: [amount] } }, id, now, this.deviceId),
        forgetCounted(productId, false),
        startTracking(productId, now, this.deviceId),
        ...(kind === "initial" ? this.dated(productId, expires, amount) : []),
        await this.log(id, productId, kind, amount, by),
      ];
    });
  }

  private dated(productId: string, day: string | null | undefined, quantity: number): Statement[] {
    return day && quantity > 0 ? [expiryRow({ productId, day, quantity }, this.now(), this.deviceId), settleExpiry(productId)] : [];
  }

  /** Newest first. */
  history(productId: string, limit: number): Promise<StockMovement[]> {
    return this.driver.all<StockMovement>(`${MOVEMENTS} WHERE m.product_id = ? ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`, [productId, limit]);
  }

  /** What people wrote down, without the sales. Newest first. */
  recent(limit: number): Promise<StockMovement[]> {
    return this.driver.all<StockMovement>(`${MOVEMENTS} WHERE m.kind <> 'sale' AND m.kind <> 'combo' ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`, [limit]);
  }

  // Counting the shelves

  async currentCount(): Promise<StockCount | null> {
    const rows = await this.driver.all<Omit<StockCount, "includeNew" | "total" | "counted"> & { includeNew: number }>(
      `SELECT c.id, c.created_at AS startedAt, c.category_id AS categoryId, g.name AS categoryName, c.include_new AS includeNew
        FROM stock_counts c LEFT JOIN categories g ON g.id = c.category_id WHERE c.device_id = ? AND c.finished_at IS NULL`, [this.deviceId]);
    const row = rows[0];
    if (!row) return null;
    const [sum] = await this.driver.all<{ total: number; counted: number }>(`SELECT COUNT(*) AS total, COUNT(i.counted) AS counted ${IN_COUNT}`, [row.id]);
    return { ...row, includeNew: row.includeNew === 1, ...sum! };
  }

  async startCount(id: string, categoryId: string | null, includeNew: boolean): Promise<StockCount> {
    this.access.need("stock");
    await saveOnce(this.driver, `SELECT 1 FROM stock_counts WHERE id = ?`, id, async () => {
      if (await this.currentCount()) throw new StoreError("count_open");
      return [insertRow("stock_counts", { id, category_id: categoryId, include_new: includeNew ? 1 : 0 }, this.now(), this.deviceId)];
    });
    return (await this.currentCount())!;
  }

  countItems(countId: string, { text = "", pending = false, limit }: CountQuery): Promise<CountItem[]> {
    const found = this.filter(text);
    return this.driver.all<CountItem>(
      `SELECT p.id AS productId, p.name, p.code, p.unit, i.counted ${IN_COUNT} ${found.sql} ${pending ? "AND i.counted IS NULL" : ""}
        ORDER BY p.name_search, p.id LIMIT ?`, [countId, ...found.params, limit]);
  }

  /** Saved at once, so the count can be left and continued. Counting again replaces the number. */
  async countItem(countId: string, productId: string, counted: number): Promise<void> {
    this.access.need("stock");
    if (!isStockAmount(counted)) throw new StoreError("invalid");
    const now = this.now();
    await this.driver.batch([
      // Without stock until now there is nothing to compare with: what is counted is where it starts.
      moveStock({ productId, kind: "initial", quantity: { sql: `? - ${stockOf("p.id")}`, params: [counted] } }, crypto.randomUUID(), now, this.deviceId),
      startTracking(productId, now, this.deviceId),
      {
        sql: `INSERT INTO stock_count_items (count_id, product_id, counted, expected, created_at, updated_at, device_id)
          VALUES (?, ?, ?, ${stockOf("?")}, ?, ?, ?)
          ON CONFLICT (count_id, product_id) DO UPDATE SET counted = excluded.counted, expected = excluded.expected, updated_at = excluded.updated_at`,
        params: [countId, productId, counted, productId, now, now, this.deviceId],
      },
    ]);
  }

  differences(countId: string): Promise<CountDifference[]> {
    return this.driver.all<CountDifference>(
      `SELECT p.id AS productId, p.name, p.unit, i.counted, i.expected, p.cost ${IN_COUNT} AND p.tracked = 1 AND i.counted <> i.expected ORDER BY p.name_search, p.id`,
      [countId]);
  }

  /** Applies the differences, all of them or none. What was not counted stays as it was. */
  async finishCount(countId: string): Promise<void> {
    const by = this.access.need("stock");
    await saveOnce(this.driver, `SELECT 1 FROM stock_counts WHERE id = ? AND finished_at IS NOT NULL`, countId, async () => {
      const now = this.now();
      const found = await this.differences(countId);
      return [
        ...found.map(({ productId, counted, expected }) => moveStock({
          productId, kind: "count", countId, quantity: { sql: "?", params: [counted - expected] },
        }, crypto.randomUUID(), now, this.deviceId)),
        { sql: `UPDATE stock_counts SET finished_at = ?, updated_at = ? WHERE id = ?`, params: [now, now, countId] },
        this.access.log("stock_count", countId, { quantity: found.length }, by, now),
      ];
    });
  }

  /** Forgets an unfinished count. The stock stays as it was. */
  async discardCount(countId: string): Promise<void> {
    this.access.need("stock");
    await this.driver.batch([
      { sql: `DELETE FROM stock_count_items WHERE count_id = ?`, params: [countId] },
      { sql: `DELETE FROM stock_counts WHERE id = ?`, params: [countId] },
    ]);
  }

  /** For a correction, `quantity` is what was left. */
  private async log(id: string, productId: string, move: StockKind, quantity: number, by: string | null): Promise<Statement> {
    const [product] = await this.driver.all<{ name: string; unit: Unit }>(`SELECT name, unit FROM products WHERE id = ?`, [productId]);
    return this.access.log("stock", id, { ...product, move, quantity }, by);
  }

  private once(id: string, work: () => Promise<Statement[]>): Promise<void> {
    return saveOnce(this.driver, `SELECT 1 FROM stock_movements WHERE id = ?`, id, work);
  }

  private now(): string {
    return new Date().toISOString();
  }
}

