import {
  cleanText, crossValues, isSameVariant, MAX_NAME, MAX_VARIANTS, searchText, variantName,
  type GroupSummary, type Product, type VariantGroup, type VariantValues,
} from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { insertRow, marks, moveStock, reservedOf, startTracking, stockOf } from "./rows.ts";

export interface VariantsInput {
  firstName: string;
  secondName: string;
  first: readonly string[];
  second: readonly string[];
  /** Which of them the product that already exists is. */
  own: VariantValues;
}
interface Member {
  id: string;
  first: string;
  second: string;
  position: number;
}

/** Sizes and colors. Each one is a product, so everything that works with a product works with it. */
export class Variants {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly access: Access;
  private readonly getProduct: (id: string) => Promise<Product | null>;

  constructor(driver: SqlDriver, deviceId: string, access: Access, getProduct: (id: string) => Promise<Product | null>) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
    this.getProduct = getProduct;
  }

  async get(groupId: string): Promise<VariantGroup | null> {
    return (await this.driver.all<VariantGroup>(`SELECT id, name, first_name AS firstName, second_name AS secondName FROM product_groups WHERE id = ?`, [groupId]))[0] ?? null;
  }

  /** In the order they were written. */
  async list(groupId: string): Promise<Product[]> {
    const found = await Promise.all((await this.members(groupId)).map((one) => this.getProduct(one.id)));
    return found.filter((one) => one !== null);
  }

  private members(groupId: string): Promise<Member[]> {
    return this.driver.all<Member>(`SELECT id, variant_first AS first, variant_second AS second, variant_position AS position FROM products
      WHERE group_id = ? AND deleted_at IS NULL ORDER BY variant_position, id`, [groupId]);
  }

  async summaries(groupIds: readonly string[]): Promise<Map<string, GroupSummary>> {
    if (!groupIds.length) return new Map();
    const rows = await this.driver.all<GroupSummary>(`SELECT g.id, g.name, COUNT(*) AS count, MIN(p.price) AS minPrice, MAX(p.price) AS maxPrice, SUM(CASE p.tracked WHEN 1 THEN ${stockOf("p.id")} - ${reservedOf("p.id")} END) AS stock
      FROM product_groups g JOIN products p ON p.group_id = g.id AND p.deleted_at IS NULL WHERE g.id IN (${marks(groupIds)}) GROUP BY g.id`, [...groupIds]);
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Makes a group from a product, which becomes one of its variants and keeps its stock, its code and its history. */
  async create(productId: string, input: VariantsInput): Promise<string> {
    const by = this.access.need("products");
    const base = await this.getProduct(productId);
    if (!base) throw new StoreError("not_found");
    const all = this.values(input);
    const [firstName, secondName] = [cleanText(input.firstName), input.second.length ? cleanText(input.secondName) : ""];
    const own = all.findIndex((one) => isSameVariant(one, input.own));
    if (base.groupId || base.comboCount || own < 0 || !firstName || (input.second.length && !secondName) || Math.max(firstName.length, secondName.length) > 30) throw new StoreError("invalid");
    this.check(base.name, all, all.length);
    const groupId = crypto.randomUUID();
    const now = new Date().toISOString();
    const name = variantName(base.name, all[own]!);
    await this.driver.batch([
      insertRow("product_groups", { id: groupId, name: base.name, first_name: firstName, second_name: secondName }, now, this.deviceId),
      {
        sql: `UPDATE products SET name = ?, name_search = ?, group_id = ?, variant_first = ?, variant_second = ?, variant_position = ?, updated_at = ?, device_id = ? WHERE id = ?`,
        params: [name, searchText(name), groupId, ...all[own]!, own, now, this.deviceId, productId],
      },
      ...all.flatMap((values, position) => (position === own ? [] : this.copy(base, base.name, groupId, values, position, now))),
      this.access.log("product_changed", productId, { name: base.name }, by, now),
    ]);
    return groupId;
  }

  /** Adds the ones that are missing. They start like the first one, without stock. Says how many there were. */
  async add(groupId: string, first: readonly string[], second: readonly string[]): Promise<number> {
    const by = this.access.need("products");
    const [group, members] = await Promise.all([this.get(groupId), this.members(groupId)]);
    const base = members[0] && await this.getProduct(members[0].id);
    if (!group || !base) throw new StoreError("not_found");
    if (Boolean(group.secondName) !== second.length > 0) throw new StoreError("invalid");
    const fresh = this.values({ first, second }).filter((one) => !members.some((old) => isSameVariant(one, [old.first, old.second])));
    this.check(group.name, fresh, members.length + fresh.length);
    if (!fresh.length) return 0;
    const now = new Date().toISOString();
    const last = members.at(-1)!.position + 1;
    await this.driver.batch([
      ...fresh.flatMap((values, n) => this.copy(base, group.name, groupId, values, last + n, now)),
      this.access.log("product_changed", base.id, { name: group.name }, by, now),
    ]);
    return fresh.length;
  }

  /** Changes the name of all of them. */
  async rename(groupId: string, text: string): Promise<void> {
    const by = this.access.need("products");
    const [members, name] = [await this.members(groupId), cleanText(text)];
    if (!members.length) throw new StoreError("not_found");
    this.check(name, members.map((one): VariantValues => [one.first, one.second]), members.length);
    const now = new Date().toISOString();
    await this.driver.batch([
      { sql: `UPDATE product_groups SET name = ?, updated_at = ?, device_id = ? WHERE id = ?`, params: [name, now, this.deviceId, groupId] },
      ...members.map((one): Statement => {
        const full = variantName(name, [one.first, one.second]);
        return { sql: `UPDATE products SET name = ?, name_search = ?, updated_at = ?, device_id = ? WHERE id = ?`, params: [full, searchText(full), now, this.deviceId, one.id] };
      }),
      this.access.log("product_changed", members[0]!.id, { name }, by, now),
    ]);
  }

  private values({ first, second }: Pick<VariantsInput, "first" | "second">): VariantValues[] {
    const clean = (list: readonly string[]) => list.map(cleanText).filter(Boolean);
    return crossValues(clean(first), clean(second));
  }
  private check(name: string, all: readonly VariantValues[], total: number): void {
    const isRepeated = all.some((one, n) => all.some((other, m) => m > n && isSameVariant(one, other)));
    if (!name || isRepeated || total > MAX_VARIANTS || all.some((one) => variantName(name, one).length > MAX_NAME)) throw new StoreError("invalid");
  }

  /** Another product like that one, with its photo, its other prices and its promotions, but without its code. */
  private copy(base: Product, group: string, groupId: string, values: VariantValues, position: number, now: string): Statement[] {
    const id = crypto.randomUUID();
    const name = variantName(group, values);
    const stamps = [now, now, this.deviceId];
    const random = `lower(hex(randomblob(16)))`;
    return [
      {
        sql: `INSERT INTO products (id, name, name_search, group_id, variant_first, variant_second, variant_position, category_id, tax_id, cost, price, unit, min_stock, created_at, updated_at, device_id)
          SELECT ?, ?, ?, ?, ?, ?, ?, category_id, tax_id, cost, price, unit, min_stock, ?, ?, ? FROM products WHERE id = ?`,
        params: [id, name, searchText(name), groupId, ...values, position, ...stamps, base.id],
      },
      ...(base.stock === null ? [] : [moveStock({ productId: id, kind: "initial", quantity: { sql: "0" } }, crypto.randomUUID(), now, this.deviceId), startTracking(id, now, this.deviceId)]),
      { sql: `INSERT INTO product_photos (product_id, data, version, created_at, updated_at, device_id) SELECT ?, data, version, ?, ?, ? FROM product_photos WHERE product_id = ?`, params: [id, ...stamps, base.id] },
      { sql: `INSERT INTO list_prices (id, list_id, product_id, price, created_at, updated_at, device_id) SELECT ${random}, list_id, ?, price, ?, ?, ? FROM list_prices WHERE product_id = ? AND presentation_id IS NULL`, params: [id, ...stamps, base.id] },
      { sql: `INSERT INTO quantity_prices (id, product_id, min_quantity, price, created_at, updated_at, device_id) SELECT ${random}, ?, min_quantity, price, ?, ?, ? FROM quantity_prices WHERE product_id = ?`, params: [id, ...stamps, base.id] },
      { sql: `INSERT INTO promotion_items (id, promotion_id, position, product_id, created_at, updated_at, device_id) SELECT ${random}, promotion_id, position, ?, ?, ?, ? FROM promotion_items WHERE product_id = ? AND presentation_id IS NULL`, params: [id, ...stamps, base.id] },
    ];
  }
}
