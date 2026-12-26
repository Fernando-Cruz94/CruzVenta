import { checkCustomer, cleanText, phoneDigits, searchText, type Customer, type CustomerInput, type Money } from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver, SqlValue } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { escapeLike, insertRow } from "./rows.ts";

export interface CustomerSummary {
  /** Without the cancelled sales. */
  count: number;
  /** What was charged minus what came back, in each main currency used. */
  totals: Money[];
  lastAt: string | null;
}

/** People who buy. Choosing one is never needed to sell, and nothing is ever owed by them. */
export class Customers {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly access: Access;

  constructor(driver: SqlDriver, deviceId: string, access: Access) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
  }

  /** By part of the name or of the phone, whatever marks it was written with. */
  async list({ text = "", limit }: { text?: string; limit: number }): Promise<Customer[]> {
    this.access.needUser();
    const { where, params } = this.filter(text);
    return this.driver.all<Customer>(`SELECT id, name, phone, notes, price_list_id AS priceListId FROM customers ${where} ORDER BY name_search, id LIMIT ?`, [...params, limit]);
  }
  async count(text = ""): Promise<number> {
    this.access.needUser();
    const { where, params } = this.filter(text);
    return (await this.driver.all<{ total: number }>(`SELECT COUNT(*) AS total FROM customers ${where}`, params))[0]!.total;
  }

  async summary(id: string): Promise<CustomerSummary> {
    this.access.needUser();
    const rows = await this.driver.all<Money & { count: number; lastAt: string }>(
      `SELECT base_currency AS currency, COUNT(*) AS count, MAX(created_at) AS lastAt, SUM(total - (SELECT COALESCE(SUM(r.total), 0) FROM refunds r WHERE r.sale_id = s.id)) AS amount
        FROM sales s WHERE customer_id = ? AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.sale_id = s.id AND r.kind = 'cancel') GROUP BY base_currency ORDER BY lastAt DESC`, [id]);
    return { count: rows.reduce((sum, row) => sum + row.count, 0), totals: rows.map(({ currency, amount }) => ({ currency, amount })), lastAt: rows[0]?.lastAt ?? null };
  }

  /** With an id that is not saved yet, creates it: asking twice makes only one. Without `priceListId` it keeps its list of prices. */
  async save(input: CustomerInput & { priceListId?: string | null }, id: string): Promise<Customer> {
    this.access.needUser();
    if (Object.keys(checkCustomer(input)).length) throw new StoreError("invalid");
    const [known] = await this.driver.all<{ removed: number; list: string | null }>(`SELECT deleted_at IS NOT NULL AS removed, price_list_id AS list FROM customers WHERE id = ?`, [id]);
    if (known?.removed) throw new StoreError("not_found");
    const priceListId = input.priceListId === undefined ? known?.list ?? null : input.priceListId;
    // A better price for somebody is for an owner to decide.
    const by = priceListId !== (known?.list ?? null) ? this.access.need("promotions") : null;
    const saved: Customer = { id, priceListId, name: cleanText(input.name), phone: cleanText(input.phone), notes: cleanText(input.notes) };
    const values = { name: saved.name, name_search: searchText(saved.name), phone: saved.phone, phone_digits: phoneDigits(saved.phone), notes: saved.notes, price_list_id: priceListId };
    const now = new Date().toISOString();
    const row = { ...values, updated_at: now, device_id: this.deviceId };
    await this.driver.batch([
      known ? { sql: `UPDATE customers SET ${Object.keys(row).map((column) => `${column} = ?`).join(", ")} WHERE id = ?`, params: [...Object.values(row), id] }
        : insertRow("customers", { id, ...values }, now, this.deviceId),
      this.access.log(known ? "customer_changed" : "customer_new", id, { name: saved.name }, by, now),
    ]);
    return saved;
  }

  /** Leaves the list, but its sales keep its name. */
  async remove(id: string): Promise<void> {
    const by = this.access.need("customer_remove");
    const [customer] = await this.driver.all<{ name: string }>(`SELECT name FROM customers WHERE id = ? AND deleted_at IS NULL`, [id]);
    if (!customer) throw new StoreError("not_found");
    // Somebody's money or products are waiting under that name.
    if ((await this.driver.all(`SELECT 1 FROM orders WHERE customer_id = ? AND state = 'open' AND kind <> 'quote' LIMIT 1`, [id])).length) throw new StoreError("orders_open");
    const now = new Date().toISOString();
    await this.driver.batch([
      { sql: `UPDATE customers SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ?`, params: [now, now, this.deviceId, id] },
      { sql: `UPDATE open_sales SET customer_id = NULL, points = 0 WHERE customer_id = ?`, params: [id] },
      this.access.log("customer_removed", id, customer, by, now),
    ]);
  }

  private filter(text: string): { where: string; params: SqlValue[] } {
    const words = searchText(text).split(" ").filter(Boolean);
    const digits = phoneDigits(text);
    const byName = words.map(() => `name_search LIKE ? ESCAPE '\\'`).join(" AND ");
    const isPhone = digits.length > 2 && !/\p{L}/u.test(text);
    return {
      where: `WHERE deleted_at IS NULL${words.length ? ` AND (${byName}${isPhone ? " OR phone_digits LIKE ?" : ""})` : ""}`,
      params: words.length ? [...words.map((word) => `%${escapeLike(word)}%`), ...(isPhone ? [`%${digits}%`] : [])] : [],
    };
  }
}
