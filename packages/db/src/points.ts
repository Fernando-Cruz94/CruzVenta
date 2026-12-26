import { cleanText, isPointsRuleValid, MAX_POINTS, pointsEarned, pointsKept, type Business, type PointsRule } from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { insertRow, saveOnce } from "./rows.ts";

/** earned: with a sale. used: to pay less. lost: what they were earned with came back. back: used in a sale that came back whole. */
export type PointKind = "earned" | "used" | "lost" | "back" | "adjust";
export interface PointMovement {
  id: string;
  kind: PointKind;
  points: number;
  saleNumber: number | null;
  note: string;
  createdAt: string;
}

/** What each customer earned by buying. The balance is always the sum of its movements. */
export class Points {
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

  /** Null stops giving them. What the customers have stays written down. */
  async setRule(rule: PointsRule | null): Promise<Business> {
    const by = this.access.need("promotions");
    if (rule && !isPointsRuleValid(rule)) throw new StoreError("invalid");
    await this.driver.batch([
      { sql: `UPDATE business SET points_per = ?, point_value = ?, updated_at = ?, device_id = ? WHERE deleted_at IS NULL`, params: [rule?.per ?? null, rule?.value ?? null, new Date().toISOString(), this.deviceId] },
      this.access.log("settings_changed", null, {}, by),
    ]);
    return (await this.getBusiness())!;
  }

  /** It can be below zero, when points already used are lost by a return. */
  async balance(customerId: string): Promise<number> {
    this.access.needUser();
    return (await this.driver.all<{ sum: number }>(`SELECT COALESCE(SUM(points), 0) AS sum FROM point_movements WHERE customer_id = ?`, [customerId]))[0]!.sum;
  }

  /** Newest first. */
  history(customerId: string, limit: number): Promise<PointMovement[]> {
    this.access.needUser();
    return this.driver.all<PointMovement>(`SELECT p.id, p.kind, p.points, s.number AS saleNumber, p.note, p.created_at AS createdAt
      FROM point_movements p LEFT JOIN sales s ON s.id = p.sale_id WHERE p.customer_id = ? ORDER BY p.created_at DESC, p.rowid DESC LIMIT ?`, [customerId, limit]);
  }

  /** Leaves the balance at that number, for example with the points of a card on paper. The same id never does it twice. */
  async adjust(id: string, customerId: string, balance: number, note: string): Promise<void> {
    const by = this.access.need("promotions");
    if (!Number.isSafeInteger(balance) || balance < 0 || balance > MAX_POINTS || cleanText(note).length > 200) throw new StoreError("invalid");
    await saveOnce(this.driver, `SELECT 1 FROM point_movements WHERE id = ?`, id, async () => {
      const [customer] = await this.driver.all<{ name: string }>(`SELECT name FROM customers WHERE id = ? AND deleted_at IS NULL`, [customerId]);
      if (!customer) throw new StoreError("not_found");
      const points = balance - (await this.balance(customerId));
      if (!points) return [];
      const now = new Date().toISOString();
      return [this.row(id, customerId, "adjust", points, null, null, now, cleanText(note)), this.access.log("points_changed", customerId, { name: customer.name, quantity: points }, by, now)];
    });
  }

  /** What a sale moves. Its points are already checked. */
  ofSale(sale: { id: string; customerId: string | null; total: number; used: number }, rule: PointsRule | null, now: string): Statement[] {
    if (!sale.customerId) return [];
    const earned = Math.min(MAX_POINTS, pointsEarned(sale.total, rule));
    return [
      ...(sale.used ? [this.row(crypto.randomUUID(), sale.customerId, "used", -sale.used, sale.id, null, now)] : []),
      ...(earned ? [this.row(crypto.randomUUID(), sale.customerId, "earned", earned, sale.id, null, now)] : []),
    ];
  }

  /** What was earned with what came back is lost. What was used only comes back with the whole sale. */
  async ofRefund(refundId: string, sale: { id: string; total: number }, kept: number, isWhole: boolean, now: string): Promise<Statement[]> {
    const rows = await this.driver.all<{ customerId: string; kind: PointKind; points: number }>(`SELECT customer_id AS customerId, kind, SUM(points) AS points FROM point_movements WHERE sale_id = ? GROUP BY customer_id, kind`, [sale.id]);
    const of = (kind: PointKind) => rows.find((row) => row.kind === kind)?.points ?? 0;
    const lost = of("earned") + of("lost") - (isWhole ? 0 : pointsKept(of("earned"), kept, sale.total));
    return [
      ...(lost > 0 ? [this.row(crypto.randomUUID(), rows[0]!.customerId, "lost", -lost, sale.id, refundId, now)] : []),
      ...(isWhole && of("used") && !of("back") ? [this.row(crypto.randomUUID(), rows[0]!.customerId, "back", -of("used"), sale.id, refundId, now)] : []),
    ];
  }

  private row(id: string, customerId: string, kind: PointKind, points: number, saleId: string | null, refundId: string | null, now: string, note = ""): Statement {
    return insertRow("point_movements", { id, customer_id: customerId, kind, points, sale_id: saleId, refund_id: refundId, note }, now, this.deviceId);
  }
}
