import {
  checkUser, cleanCode, cleanText, isAllowed, isPin, LOCK_MINUTES, MAX_WAIT, newRecoveryCode, waitAfter,
  type Action, type Permission, type Role, type User, type UserInput,
} from "@cruzventa/core";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { insertRow } from "./rows.ts";

export type ActivityKind =
  | "sale" | "discount" | "sale_discarded" | "cancel" | "return"
  | "product_new" | "product_price" | "product_changed" | "product_removed" | "category_changed"
  | "stock" | "stock_count" | "expiry_changed" | "shift_open" | "shift_close" | "cash_in" | "cash_out" | "exchange"
  | "purchase" | "expense" | "bill_paid" | "payment_undone" | "bill_cancelled" | "supplier_new" | "supplier_changed" | "supplier_removed" | "expenses_changed"
  | "order_new" | "order_changed" | "order_paid" | "order_undone" | "order_cancelled" | "points_changed"
  | "customer_new" | "customer_changed" | "customer_removed" | "import" | "export"
  | "promotion_new" | "promotion_changed" | "promotion_removed" | "list_new" | "list_changed" | "list_removed" | "list_used" | "specials_changed"
  | "settings_changed" | "rate_changed" | "tax_changed"
  | "user_new" | "user_changed" | "user_removed" | "pin_on" | "pin_off" | "pin_blocked" | "code_used" | "code_new";
/** Only what helps to understand it later. */
export interface ActivityDetail {
  name?: string;
  amount?: number;
  from?: number;
  to?: number;
  currency?: string;
  /** The kind of a stock movement. */
  move?: string;
  quantity?: number;
  unit?: string;
  /** How many products an import added and changed. */
  created?: number;
  changed?: number;
  /** What was taken out to a file. */
  what?: string;
}
export interface Activity {
  id: string;
  kind: ActivityKind;
  at: string;
  /** Null when the PIN was off. */
  user: string | null;
  approvedBy: string | null;
  detail: ActivityDetail;
  /** The number of the sale, the order or the shift it is about. */
  number: number | null;
}
export interface ActivityQuery {
  userId?: string | null;
  /** Without the sales, which are most of the list. */
  important?: boolean;
  limit: number;
}

/** Who did something. Its parameter is a column with the id of what was done. */
export const doneBy = (subject: string, kinds?: string) =>
  `(SELECT u.name FROM activity a JOIN users u ON u.id = a.user_id WHERE a.subject_id = ${subject}${kinds ? ` AND a.kind IN (${kinds})` : ""} ORDER BY a.created_at LIMIT 1)`;

const ROUNDS = 150_000;
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

async function hash(secret: string, salt: string, rounds: number): Promise<string> {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", text.encode(secret), "PBKDF2", false, ["deriveBits"]);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: text.encode(salt), iterations: rounds }, key, 256)));
}
async function protect(secret: string): Promise<{ salt: string; hash: string; rounds: number }> {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await hash(secret, salt, ROUNDS), rounds: ROUNDS };
}

type UserRow = { id: string; name: string; role: Role; permissions: string };
type Secret = { salt: string; hash: string; rounds: number };
const USERS = `SELECT id, name, role, permissions FROM users WHERE deleted_at IS NULL`;
const PIN = `pin_salt AS salt, pin_hash AS hash, pin_rounds AS rounds`;
const toUser = ({ permissions, ...user }: UserRow): User => ({ ...user, permissions: permissions.split(" ").filter(Boolean) as Permission[] });

/** Who is using the program and what they can do. With the PIN off, everything is allowed to everyone. */
export class Access {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private on = false;
  private minutes = 0;
  private current: User | null = null;
  /** What an owner allowed the current person to do, and which owner. */
  private readonly approvals = new Map<Action, string>();

  constructor(driver: SqlDriver, deviceId: string) {
    this.driver = driver;
    this.deviceId = deviceId;
  }

  async load(): Promise<void> {
    const [row] = await this.driver.all<{ enabled: number; minutes: number }>(`SELECT enabled, lock_minutes AS minutes FROM access`);
    this.on = row?.enabled === 1;
    this.minutes = row?.minutes ?? 0;
  }

  get enabled(): boolean { return this.on; }
  get lockMinutes(): number { return this.minutes; }
  get user(): User | null { return this.current; }

  can(action: Action): boolean {
    return !this.on || (this.current !== null && isAllowed(this.current, action));
  }

  /** Stops what is not allowed. Gives back the owner who approved it, if somebody had to. */
  need(action: Action): string | null {
    if (this.can(action)) return null;
    const owner = this.current && this.approvals.get(action);
    if (!owner) throw new StoreError("not_allowed", this.current && action);
    return owner;
  }
  /** For what anybody can do once inside. */
  needUser(): void {
    if (this.on && !this.current) throw new StoreError("not_allowed");
  }

  /** The line of the log, to be saved together with what it tells. */
  log(kind: ActivityKind, subjectId: string | null, detail: ActivityDetail, approvedBy: string | null = null, now = new Date().toISOString()): Statement {
    return this.write(kind, subjectId, detail, this.current?.id ?? null, approvedBy, now);
  }
  write(kind: ActivityKind, subjectId: string | null, detail: ActivityDetail, userId: string | null, approvedBy: string | null, now: string): Statement {
    return insertRow("activity", { id: crypto.randomUUID(), kind, user_id: userId, approved_by: approvedBy, subject_id: subjectId, detail: JSON.stringify(detail) }, now, this.deviceId);
  }

  // Coming in and going out

  async users(): Promise<User[]> {
    return (await this.driver.all<UserRow>(`${USERS} ORDER BY role DESC, created_at, id`)).map(toUser);
  }

  async enter(userId: string, pin: string): Promise<User> {
    const [found] = await this.driver.all<UserRow & Secret>(`SELECT id, name, role, permissions, ${PIN} FROM users WHERE id = ? AND deleted_at IS NULL`, [userId]);
    if (!found) throw new StoreError("not_found");
    await this.attempt(async () => (await hash(pin, found.salt, found.rounds)) === found.hash);
    const { salt: _, hash: _hash, rounds: _rounds, ...row } = found;
    this.approvals.clear();
    return (this.current = toUser(row));
  }

  leave(): void {
    this.current = null;
    this.approvals.clear();
  }

  /** An owner lets the current person do one thing. It lasts until the next time it is asked for, or until `forget`. */
  async approve(action: Action, pin: string): Promise<void> {
    this.needUser();
    this.approvals.delete(action);
    const owners = await this.driver.all<Secret & { id: string }>(`SELECT id, ${PIN} FROM users WHERE role = 'owner' AND deleted_at IS NULL`);
    let approver = "";
    await this.attempt(async () => {
      for (const owner of owners) if ((await hash(pin, owner.salt, owner.rounds)) === owner.hash) approver = owner.id;
      return approver !== "";
    });
    this.approvals.set(action, approver);
  }
  /** Ends one approval, or all of them. */
  forget(action?: Action): void {
    if (action) this.approvals.delete(action);
    else this.approvals.clear();
  }

  // Setting it up

  /** Turns the PIN on and enters as the owner. The code is shown once: only its fingerprint is kept. */
  async enable(name: string, pin: string): Promise<string> {
    if (this.on) throw new StoreError("invalid");
    const input: UserInput = { name, role: "owner", permissions: [], pin };
    if (Object.keys(checkUser(input, true)).length) throw new StoreError("invalid");
    const now = new Date().toISOString();
    const code = newRecoveryCode();
    const [secret, before] = await Promise.all([protect(cleanCode(code)), this.users()]);
    const known = before.find((user) => user.role === "owner");
    const id = known?.id ?? crypto.randomUUID();
    await this.freeName(name, id);
    await this.driver.batch([
      await this.userRow(input, known?.id, id, now),
      { sql: `DELETE FROM access` },
      insertRow("access", { id: 1, enabled: 1, lock_minutes: 5, code_salt: secret.salt, code_hash: secret.hash, code_rounds: secret.rounds }, now, this.deviceId),
      this.write("pin_on", id, {}, id, null, now),
      this.clearFails(),
    ]);
    await this.load();
    this.approvals.clear();
    this.current = (await this.users()).find((user) => user.id === id)!;
    return code;
  }

  /** The people stay saved, in case it is turned on again. */
  async disable(): Promise<void> {
    const by = this.need("users");
    await this.driver.batch([{ sql: `UPDATE access SET enabled = 0` }, this.log("pin_off", null, {}, by)]);
    await this.load();
    this.leave();
  }

  async setLockMinutes(minutes: number): Promise<void> {
    const by = this.need("users");
    if (!(LOCK_MINUTES as readonly number[]).includes(minutes)) throw new StoreError("invalid");
    await this.driver.batch([{ sql: `UPDATE access SET lock_minutes = ?`, params: [minutes] }, this.log("settings_changed", null, {}, by)]);
    await this.load();
  }

  async saveUser(input: UserInput, id?: string): Promise<User> {
    const by = this.need("users");
    if (!this.on || Object.keys(checkUser(input, !id)).length) throw new StoreError("invalid");
    const before = id ? (await this.users()).find((user) => user.id === id) : undefined;
    if (id && !before) throw new StoreError("not_found");
    if (before?.role === "owner" && input.role !== "owner") await this.keepOwner(before.id);
    const userId = id ?? crypto.randomUUID();
    await this.freeName(input.name, userId);
    const now = new Date().toISOString();
    await this.driver.batch([await this.userRow(input, id, userId, now), this.log(id ? "user_changed" : "user_new", userId, { name: cleanText(input.name) }, by, now)]);
    const saved = (await this.users()).find((user) => user.id === userId)!;
    if (this.current?.id === userId) this.current = saved;
    return saved;
  }

  async removeUser(id: string): Promise<void> {
    const by = this.need("users");
    const user = (await this.users()).find((one) => one.id === id);
    if (!user || user.id === this.current?.id) throw new StoreError("invalid");
    if (user.role === "owner") await this.keepOwner(id);
    const now = new Date().toISOString();
    await this.driver.batch([
      { sql: `UPDATE users SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ?`, params: [now, now, this.deviceId, id] },
      this.log("user_removed", id, { name: user.name }, by, now),
    ]);
  }

  /** Gives a new code. The one before stops working. */
  async renewCode(): Promise<string> {
    const by = this.need("users");
    const code = newRecoveryCode();
    await this.driver.batch([await this.codeRow(code), this.log("code_new", null, {}, by)]);
    return code;
  }

  /** With the code on paper an owner gets a new PIN, enters, and gets another code. */
  async recover(code: string, ownerId: string, pin: string): Promise<string> {
    if (!isPin(pin)) throw new StoreError("invalid");
    const [saved] = await this.driver.all<Secret>(`SELECT code_salt AS salt, code_hash AS hash, code_rounds AS rounds FROM access WHERE enabled = 1`);
    const owner = (await this.users()).find((user) => user.id === ownerId && user.role === "owner");
    if (!saved || !owner) throw new StoreError("not_found");
    await this.attempt(async () => (await hash(cleanCode(code), saved.salt, saved.rounds)) === saved.hash);
    const now = new Date().toISOString();
    const next = newRecoveryCode();
    await this.driver.batch([
      await this.userRow({ ...owner, pin }, owner.id, owner.id, now), await this.codeRow(next), this.write("code_used", owner.id, {}, owner.id, null, now),
    ]);
    this.approvals.clear();
    this.current = owner;
    return next;
  }

  // The log

  async activity({ userId, important, limit }: ActivityQuery): Promise<Activity[]> {
    this.need("users");
    const params: SqlValue[] = [...(userId ? [userId] : []), limit];
    const rows = await this.driver.all<Omit<Activity, "detail"> & { detail: string }>(
      `SELECT a.id, a.kind, a.created_at AS at, u.name AS user, o.name AS approvedBy, a.detail, IIF(a.kind LIKE 'order%', d.number, COALESCE(s.number, t.number)) AS number
        FROM activity a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN users o ON o.id = a.approved_by
        LEFT JOIN sales s ON s.id = a.subject_id LEFT JOIN shifts t ON t.id = a.subject_id LEFT JOIN orders d ON d.id = a.subject_id
        WHERE 1 = 1${userId ? " AND a.user_id = ?" : ""}${important ? " AND a.kind <> 'sale'" : ""} ORDER BY a.created_at DESC, a.rowid DESC LIMIT ?`, params);
    return rows.map((row) => ({ ...row, detail: JSON.parse(row.detail) as ActivityDetail }));
  }

  // Helpers

  /** Counts the attempt before checking it, so closing the program does not give free tries. */
  private async attempt(check: () => Promise<boolean>): Promise<void> {
    const [row] = await this.driver.all<{ value: string }>(`SELECT value FROM local_meta WHERE key = 'pin_fails'`);
    const before = row ? JSON.parse(row.value) as { fails: number; until: number } : { fails: 0, until: 0 };
    // A clock that was moved back must not close the program for years.
    const left = Math.min(before.until - Date.now(), MAX_WAIT);
    if (left > 0) throw new StoreError("pin_wait", String(Math.ceil(left / 1000)));
    const fails = before.fails + 1;
    const wait = waitAfter(fails);
    const record = (sql: string, value: string): Statement => ({ sql, params: ["pin_fails", value] });
    await this.driver.batch([record(`INSERT OR REPLACE INTO local_meta (key, value) VALUES (?, ?)`, JSON.stringify({ fails, until: wait ? Date.now() + wait : 0 }))]);
    if (await check()) return this.driver.batch([this.clearFails()]);
    if (!wait) throw new StoreError("pin_wrong");
    await this.driver.batch([this.log("pin_blocked", null, {})]);
    throw new StoreError("pin_wait", String(wait / 1000));
  }
  private clearFails(): Statement {
    return { sql: `DELETE FROM local_meta WHERE key = 'pin_fails'` };
  }

  private async keepOwner(id: string): Promise<void> {
    if (!(await this.users()).some((user) => user.role === "owner" && user.id !== id)) throw new StoreError("last_owner");
  }
  private async freeName(name: string, id: string): Promise<void> {
    const same = (text: string) => cleanText(text).toLocaleLowerCase();
    if ((await this.users()).some((user) => user.id !== id && same(user.name) === same(name))) throw new StoreError("name_taken");
  }

  private async codeRow(code: string): Promise<Statement> {
    const secret = await protect(cleanCode(code));
    return { sql: `UPDATE access SET code_salt = ?, code_hash = ?, code_rounds = ?, updated_at = ?`, params: [secret.salt, secret.hash, secret.rounds, new Date().toISOString()] };
  }

  private async userRow({ name, role, permissions, pin }: UserInput, known: string | undefined, id: string, now: string): Promise<Statement> {
    const secret = pin === null ? null : await protect(pin);
    const values: Record<string, SqlValue> = {
      name: cleanText(name), role, permissions: role === "owner" ? "" : permissions.join(" "),
      ...(secret && { pin_salt: secret.salt, pin_hash: secret.hash, pin_rounds: secret.rounds }),
    };
    if (!known) return insertRow("users", { id, ...values }, now, this.deviceId);
    const row = { ...values, updated_at: now, device_id: this.deviceId };
    return { sql: `UPDATE users SET ${Object.keys(row).map((column) => `${column} = ?`).join(", ")} WHERE id = ?`, params: [...Object.values(row), id] };
  }
}
