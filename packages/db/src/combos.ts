import { areComboItemsValid, type ComboItem, type Product, type Unit } from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { insertRow, marks } from "./rows.ts";

/** One product inside a combo. */
export interface ComboPart extends ComboItem {
  name: string;
  unit: Unit;
  price: number;
  /** Zero when nobody wrote it down. */
  cost: number;
  stock: number | null;
}

/** Products made of other products. */
export class Combos {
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

  /** What each of those products is made of. The ones that are not combos are left out. */
  async parts(comboIds: readonly string[]): Promise<Map<string, ComboItem[]>> {
    const found = new Map<string, ComboItem[]>();
    if (!comboIds.length) return found;
    const rows = await this.driver.all<ComboItem & { comboId: string }>(
      `SELECT combo_id AS comboId, product_id AS productId, quantity FROM combo_items WHERE combo_id IN (${marks(comboIds)}) ORDER BY combo_id, position`, [...comboIds]);
    for (const { comboId, ...item } of rows) found.set(comboId, [...(found.get(comboId) ?? []), item]);
    return found;
  }

  async items(comboId: string): Promise<ComboPart[]> {
    const items = (await this.parts([comboId])).get(comboId) ?? [];
    const products = await Promise.all(items.map((item) => this.getProduct(item.productId)));
    return items.flatMap((item, n) => {
      const product = products[n];
      return product ? [{ ...item, name: product.name, unit: product.unit, price: product.price, cost: product.cost, stock: product.stock }] : [];
    });
  }

  /** What stops a product from being a combo: it would have two stocks. */
  isPossible = (product: Product): boolean => product.stock === null && !product.presentationCount && !product.groupId;

  /** Says what a product is made of. With nothing, it is an ordinary product again. */
  async save(comboId: string, items: readonly ComboItem[]): Promise<void> {
    const by = this.access.need("products");
    const [combo, ...parts] = await Promise.all([comboId, ...items.map((item) => item.productId)].map((id) => this.getProduct(id)));
    if (!combo || parts.some((one) => !one)) throw new StoreError("not_found");
    if (!areComboItemsValid(items) || !this.isPossible(combo) || parts.some((one) => one!.comboCount || one!.id === comboId)) throw new StoreError("invalid");
    // A combo inside another one would hide what is really sold.
    if (items.length && (await this.using(comboId)).length) throw new StoreError("in_combo", (await this.using(comboId))[0]);
    const now = new Date().toISOString();
    await this.driver.batch([
      { sql: `DELETE FROM combo_items WHERE combo_id = ?`, params: [comboId] },
      { sql: `UPDATE products SET unit = 'unit', updated_at = ?, device_id = ? WHERE id = ?`, params: [now, this.deviceId, comboId] },
      ...items.map((item, position) => insertRow("combo_items", { combo_id: comboId, product_id: item.productId, position, quantity: item.quantity }, now, this.deviceId)),
      this.access.log("product_changed", comboId, { name: combo.name }, by, now),
    ]);
  }

  /** Names of the combos a product is in. */
  async using(productId: string): Promise<string[]> {
    return (await this.driver.all<{ name: string }>(
      `SELECT p.name FROM combo_items i JOIN products p ON p.id = i.combo_id WHERE i.product_id = ? AND p.deleted_at IS NULL ORDER BY p.name_search`, [productId])).map((row) => row.name);
  }
}
