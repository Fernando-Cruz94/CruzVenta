import {
  checkExchange, checkMovement, cleanText, countTotal, findCurrency, isCashAmount,
  type CashCount, type Minor, type Money, type MovementInput, type MovementReason, type OtherMethod,
} from "@cruzventa/core";
import { doneBy, type Access, type ActivityKind } from "./access.ts";
import type { SqlDriver, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { insertRow, OPEN_SHIFT, saveOnce } from "./rows.ts";

export interface Shift {
  id: string;
  number: number;
  openedAt: string;
}
export interface CashMovement extends Money {
  id: string;
  kind: "opening" | "in" | "out";
  reason: MovementReason | "opening";
  note: string;
  /** The same in both halves of an exchange. */
  exchangeId: string | null;
  by: string | null;
  createdAt: string;
}
export interface ClosedShift extends Shift {
  closedAt: string;
  note: string;
  /** Counted minus expected, one per currency. */
  differences: Money[];
}
/** What happened with one currency during a shift. */
export interface ShiftCurrency {
  currency: string;
  opening: Minor;
  sales: Minor;
  refunds: Minor;
  /** Received for orders and layaways that were not delivered yet, and what was given back of it. */
  advances: Minor;
  advancesBack: Minor;
  in: Minor;
  out: Minor;
  expected: Minor;
  counted: Minor;
}
/** Charged without cash during a shift, to compare with the bank. It is not in the drawer. */
export interface ShiftOther {
  method: OtherMethod;
  currency: string;
  count: number;
  sales: Minor;
  refunds: Minor;
  advances: Minor;
  advancesBack: Minor;
}
export interface ShiftReport extends Omit<ClosedShift, "differences"> {
  openedBy: string | null;
  closedBy: string | null;
  salesCount: number;
  currencies: ShiftCurrency[];
  others: ShiftOther[];
  movements: CashMovement[];
}

const SHIFT = `s.id, s.number, s.created_at AS openedAt`;
const MOVEMENTS = `SELECT id, kind, reason, note, exchange_id AS exchangeId, currency, amount, created_at AS createdAt,
  COALESCE(${doneBy("COALESCE(cash_movements.exchange_id, cash_movements.id)")},
    (SELECT u.name FROM bill_payments p LEFT JOIN bill_payment_voids v ON v.payment_id = p.id JOIN activity a ON a.subject_id = p.bill_id JOIN users u ON u.id = a.user_id
      WHERE (p.movement_id = cash_movements.id OR v.movement_id = cash_movements.id) AND a.created_at = cash_movements.created_at LIMIT 1)) AS by
  FROM cash_movements WHERE shift_id = ? ORDER BY created_at, exchange_id, kind DESC, rowid`;

/** The cash drawer. Records are added and never changed, and ids come from outside so a retry cannot repeat one. */
export class Cash {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly access: Access;

  constructor(driver: SqlDriver, deviceId: string, access: Access) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
  }

  async current(): Promise<Shift | null> {
    const rows = await this.driver.all<Shift>(`SELECT ${SHIFT} FROM shifts s WHERE s.id = (${OPEN_SHIFT})`, [this.deviceId]);
    return rows[0] ?? null;
  }

  movements(shiftId: string): Promise<CashMovement[]> {
    return this.driver.all<CashMovement>(MOVEMENTS, [shiftId]);
  }

  /** Every currency that must be counted: the ones in use plus any that moved during the shift. */
  async currenciesToCount(shiftId: string, inUse: readonly string[]): Promise<string[]> {
    const rows = await this.driver.all<{ currency: string }>(`SELECT DISTINCT currency FROM drawer WHERE shift_id = ?`, [shiftId]);
    return [...new Set([...inUse, ...rows.map((row) => row.currency).sort()])];
  }

  async open(id: string, opening: readonly Money[]): Promise<Shift> {
    this.access.needUser();
    const currencies = new Set(opening.map((money) => money.currency));
    if (!opening.length || currencies.size !== opening.length) throw new StoreError("invalid");
    if (opening.some(({ currency, amount }) => !findCurrency(currency) || !isCashAmount(amount))) throw new StoreError("invalid");
    const now = new Date().toISOString();
    await this.once(`SELECT 1 FROM shifts WHERE id = ?`, id, async () => {
      if (await this.current()) throw new StoreError("shift_open");
      return [
        {
          sql: `INSERT INTO shifts (id, number, created_at, updated_at, device_id)
            VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM shifts WHERE device_id = ?), ?, ?, ?)`,
          params: [id, this.deviceId, now, now, this.deviceId],
        },
        ...opening.map(({ currency, amount }) => insertRow("cash_movements", {
          id: crypto.randomUUID(), shift_id: id, kind: "opening", reason: "opening", note: "", currency, amount,
        }, now, this.deviceId)),
        this.access.log("shift_open", id, {}, null, now),
      ];
    });
    const rows = await this.driver.all<Shift>(`SELECT ${SHIFT} FROM shifts s WHERE s.id = ?`, [id]);
    return rows[0]!;
  }

  async move(id: string, input: MovementInput): Promise<void> {
    const by = input.kind === "out" ? this.access.need("cash_out") : (this.access.needUser(), null);
    if (Object.keys(checkMovement(input)).length || !findCurrency(input.currency)) throw new StoreError("invalid");
    await this.once(`SELECT 1 FROM cash_movements WHERE id = ?`, id, async () => {
      const shift = await this.needShift();
      return [insertRow("cash_movements", {
        id, shift_id: shift.id, kind: input.kind, reason: input.reason, note: cleanText(input.note), currency: input.currency, amount: input.amount,
      }, new Date().toISOString(), this.deviceId), this.access.log(`cash_${input.kind}` satisfies ActivityKind, id, { amount: input.amount, currency: input.currency }, by)];
    });
  }

  /** Both halves are saved together, or none. */
  async exchange(id: string, out: Money, into: Money): Promise<void> {
    const by = this.access.need("cash_out");
    if (Object.keys(checkExchange(out, into)).length || out.currency === into.currency) throw new StoreError("invalid");
    if (!findCurrency(out.currency) || !findCurrency(into.currency)) throw new StoreError("invalid");
    await this.once(`SELECT 1 FROM cash_movements WHERE exchange_id = ?`, id, async () => {
      const shift = await this.needShift();
      const now = new Date().toISOString();
      return [...([["out", out], ["in", into]] as const).map(([kind, { currency, amount }]) => insertRow("cash_movements", {
        id: crypto.randomUUID(), shift_id: shift.id, kind, reason: "exchange", note: "", exchange_id: id, currency, amount,
      }, now, this.deviceId)), this.access.log("exchange", id, { amount: out.amount, currency: out.currency }, by, now)];
    });
  }

  /**
   * Ends the shift. What should be there is worked out by the database inside the same save,
   * so nothing can slip in between. Once done it cannot be counted again.
   */
  async close(shiftId: string, counts: readonly CashCount[], note: string): Promise<ShiftReport> {
    const done = await this.report(shiftId);
    if (done) return done;
    this.access.needUser();
    const needed = await this.currenciesToCount(shiftId, []);
    const totals = counts.map(countTotal);
    const currencies = new Set(counts.map((count) => count.currency));
    if (!counts.length || currencies.size !== counts.length || needed.some((currency) => !currencies.has(currency))) throw new StoreError("invalid");
    if (totals.includes(null) || counts.some((count) => !findCurrency(count.currency)) || cleanText(note).length > 200) throw new StoreError("invalid");
    const now = new Date().toISOString();
    await this.once(`SELECT 1 FROM shift_closings WHERE shift_id = ?`, shiftId, async () => {
      if ((await this.needShift()).id !== shiftId) throw new StoreError("no_shift");
      return [
        ...counts.map(({ currency, other }, n) => ({
          sql: `INSERT INTO shift_counts (shift_id, currency, expected, counted, other, created_at, updated_at, device_id)
            VALUES (?, ?, (SELECT COALESCE(SUM(amount), 0) FROM drawer WHERE shift_id = ? AND currency = ?), ?, ?, ?, ?, ?)`,
          params: [shiftId, currency, shiftId, currency, totals[n]!, other, now, now, this.deviceId],
        })),
        ...counts.flatMap(({ currency, pieces }) => pieces.filter((piece) => piece.quantity > 0).map(({ value, quantity }) =>
          insertRow("shift_count_pieces", { shift_id: shiftId, currency, value, quantity }, now, this.deviceId))),
        insertRow("shift_closings", { shift_id: shiftId, note: cleanText(note) }, now, this.deviceId),
        this.access.log("shift_close", shiftId, {}, null, now),
      ];
    });
    return (await this.report(shiftId))!;
  }

  /** Null while the shift is open: nobody sees what should be there before counting. */
  async report(shiftId: string): Promise<ShiftReport | null> {
    const [shift] = await this.driver.all<Omit<ShiftReport, "salesCount" | "currencies" | "others" | "movements">>(
      `SELECT ${SHIFT}, c.created_at AS closedAt, c.note, ${doneBy("s.id", "'shift_open'")} AS openedBy, ${doneBy("s.id", "'shift_close'")} AS closedBy
        FROM shifts s JOIN shift_closings c ON c.shift_id = s.id WHERE s.id = ?`, [shiftId]);
    if (!shift) return null;
    const [currencies, movements, sales, others] = await Promise.all([
      this.driver.all<ShiftCurrency>(
        `SELECT c.currency, c.expected, c.counted, SUM(IIF(d.kind = 'opening', d.amount, 0)) AS opening, SUM(IIF(d.kind = 'sale', d.amount, 0)) AS sales,
          SUM(IIF(d.kind = 'refund', -d.amount, 0)) AS refunds,
          SUM(IIF(d.kind = 'advance', d.amount, 0)) AS advances, SUM(IIF(d.kind = 'advance_back', -d.amount, 0)) AS advancesBack,
          SUM(IIF(d.kind = 'in', d.amount, 0)) AS "in", SUM(IIF(d.kind = 'out', -d.amount, 0)) AS "out"
          FROM shift_counts c LEFT JOIN drawer d ON d.shift_id = c.shift_id AND d.currency = c.currency
          WHERE c.shift_id = ? GROUP BY c.currency ORDER BY MIN(c.rowid)`, [shiftId]),
      this.movements(shiftId),
      this.driver.all<{ total: number }>(`SELECT COUNT(*) AS total FROM sales WHERE shift_id = ?`, [shiftId]),
      this.driver.all<ShiftOther>(
        `SELECT method, currency, SUM(charged) AS count, SUM(paid) AS sales, SUM(returned) AS refunds, SUM(advance) AS advances, SUM(back) AS advancesBack FROM (
          SELECT p.method, p.currency, 1 AS charged, p.amount AS paid, 0 AS returned, 0 AS advance, 0 AS back FROM sales s JOIN payments p ON p.sale_id = s.id WHERE s.shift_id = ? AND p.method <> 'cash' AND p.order_payment_id IS NULL
          UNION ALL SELECT back_method, back_currency, 0, 0, back_amount, 0, 0 FROM refunds WHERE shift_id = ? AND back_method IS NOT NULL
          UNION ALL SELECT method, currency, 0, 0, 0, IIF(kind = 'in', amount, 0), IIF(kind = 'back', amount, 0) FROM order_payments WHERE shift_id = ? AND method <> 'cash')
          GROUP BY method, currency ORDER BY method, currency`, [shiftId, shiftId, shiftId]),
    ]);
    return { ...shift, currencies, others, movements, salesCount: sales[0]!.total };
  }

  async countClosed(): Promise<number> {
    const rows = await this.driver.all<{ total: number }>(`SELECT COUNT(*) AS total FROM shift_closings`);
    return rows[0]!.total;
  }

  /** Newest first. */
  async listClosed(limit: number): Promise<ClosedShift[]> {
    const shifts = await this.driver.all<Omit<ClosedShift, "differences">>(
      `SELECT ${SHIFT}, c.created_at AS closedAt, c.note FROM shifts s JOIN shift_closings c ON c.shift_id = s.id
        ORDER BY s.created_at DESC, s.number DESC LIMIT ?`, [limit]);
    if (!shifts.length) return [];
    const rows = await this.driver.all<Money & { shiftId: string }>(
      `SELECT shift_id AS shiftId, currency, counted - expected AS amount FROM shift_counts
        WHERE shift_id IN (${shifts.map(() => "?").join(", ")}) ORDER BY rowid`, shifts.map((shift) => shift.id));
    return shifts.map((shift) => ({
      ...shift, differences: rows.filter((row) => row.shiftId === shift.id).map(({ currency, amount }) => ({ currency, amount })),
    }));
  }

  /** What was left in the drawer at the last count. */
  lastCounted(): Promise<Money[]> {
    return this.driver.all<Money>(
      `SELECT currency, counted AS amount FROM shift_counts WHERE shift_id =
        (SELECT s.id FROM shifts s JOIN shift_closings c ON c.shift_id = s.id ORDER BY c.created_at DESC, s.number DESC LIMIT 1) ORDER BY rowid`);
  }

  private async needShift(): Promise<Shift> {
    const shift = await this.current();
    if (!shift) throw new StoreError("no_shift");
    return shift;
  }

  private once(find: string, id: string, build: () => Promise<Statement[]>): Promise<void> {
    return saveOnce(this.driver, find, id, build);
  }
}
