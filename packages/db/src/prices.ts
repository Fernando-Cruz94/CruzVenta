import {
  checkPriceList, checkPromotion, cleanText, isQuantityPriceValid, NO_SPECIALS, priceBook,
  type Business, type ListPrice, type Minor, type PriceBook, type PriceList, type PriceListInput, type Promotion, type PromotionInput, type QuantityPrice, type SoldItem,
} from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { insertRow } from "./rows.ts";

/** The other prices of one product. */
export interface Specials {
  byQuantity: QuantityPrice[];
  inLists: Array<Omit<ListPrice, "productId">>;
}
export interface SavedPromotion extends Promotion {
  /** Names of its products, in the same order. */
  itemNames: string[];
  categoryName: string | null;
  /** In how many sales it was used, without the cancelled ones, and what it took off in the main currency of today. */
  sales: number;
  amount: Minor;
}

const NAME = (product: string, presentation: string) => `${product}.name || COALESCE(' · ' || ${presentation}.name, '')`;
type PromotionRow = Omit<SavedPromotion, "days" | "active" | "items" | "itemNames" | "reward"> & { days: string; active: number; rewardProductId: string | null; rewardPresentationId: string | null };

/** Promotions, lists of prices and prices by quantity. */
export class Prices {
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

  /** What the sale needs to know, of all the products or only of some. Nothing when the business does not use it. */
  async book(productIds?: readonly string[]): Promise<PriceBook> {
    if ((await this.getBusiness())?.modulesOff.includes("promos")) return NO_SPECIALS;
    const only = productIds ? ` AND x.product_id IN (${productIds.map(() => "?").join(", ")})` : "";
    const params = productIds ?? [];
    const [lists, listPrices, quantityPrices, promotions] = await Promise.all([
      this.lists(),
      this.driver.all<ListPrice>(`SELECT x.list_id AS listId, x.product_id AS productId, x.presentation_id AS presentationId, x.price
        FROM list_prices x JOIN price_lists l ON l.id = x.list_id AND l.deleted_at IS NULL WHERE 1 = 1${only}`, [...params]),
      this.driver.all<QuantityPrice & { productId: string }>(`SELECT x.product_id AS productId, x.min_quantity AS minQuantity, x.price FROM quantity_prices x WHERE 1 = 1${only}`, [...params]),
      this.readPromotions(" AND p.active = 1"),
    ]);
    return priceBook({ lists, listPrices, quantityPrices, promotions });
  }

  // Promotions

  async promotions(): Promise<SavedPromotion[]> {
    this.access.need("promotions");
    return this.readPromotions("");
  }

  private async readPromotions(where: string): Promise<SavedPromotion[]> {
    const used = `FROM sale_promotions u JOIN sales s ON s.id = u.sale_id
      WHERE u.promotion_id = p.id AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.sale_id = s.id AND r.kind = 'cancel')`;
    const [rows, items] = await Promise.all([
      this.driver.all<PromotionRow>(`SELECT p.id, p.name, p.kind, p.value_kind AS valueKind, p.value, p.buy, p.get_units AS get, p.scope, p.category_id AS categoryId, c.name AS categoryName,
        p.reward_product_id AS rewardProductId, p.reward_presentation_id AS rewardPresentationId, ${NAME("rp", "rv")} AS rewardName,
        p.min_total AS minTotal, p.from_day AS fromDay, p.to_day AS toDay, p.days, p.active,
        ${where ? "0 AS sales, 0 AS amount" : `(SELECT COUNT(DISTINCT u.sale_id) ${used}) AS sales,
        (SELECT COALESCE(SUM(u.amount), 0) ${used} AND s.base_currency = (SELECT base_currency FROM business WHERE deleted_at IS NULL LIMIT 1)) AS amount`}
        FROM promotions p LEFT JOIN categories c ON c.id = p.category_id AND c.deleted_at IS NULL
        LEFT JOIN products rp ON rp.id = p.reward_product_id AND rp.deleted_at IS NULL LEFT JOIN product_presentations rv ON rv.id = p.reward_presentation_id
        WHERE p.deleted_at IS NULL${where} ORDER BY p.created_at DESC, p.id`),
      this.driver.all<SoldItem & { promotionId: string; name: string }>(`SELECT i.promotion_id AS promotionId, i.product_id AS productId, i.presentation_id AS presentationId, ${NAME("p", "v")} AS name
        FROM promotion_items i JOIN products p ON p.id = i.product_id AND p.deleted_at IS NULL LEFT JOIN product_presentations v ON v.id = i.presentation_id
        WHERE i.presentation_id IS NULL OR v.deleted_at IS NULL ORDER BY i.promotion_id, i.position`),
    ]);
    return rows.map(({ days, active, rewardProductId, rewardPresentationId, ...row }) => {
      const own = items.filter((item) => item.promotionId === row.id);
      return {
        ...row, active: active === 1, days: days ? days.split(" ").map(Number) : [], items: own.map(({ productId, presentationId }) => ({ productId, presentationId })), itemNames: own.map((item) => item.name),
        reward: rewardProductId === null || row.rewardName === null ? null : { productId: rewardProductId, presentationId: rewardPresentationId },
      };
    });
  }

  /** With an id that is not saved yet, creates it. */
  async savePromotion(input: PromotionInput, id: string): Promise<void> {
    const by = this.access.need("promotions");
    if (Object.keys(checkPromotion(input)).length) throw new StoreError("invalid");
    const { kind } = input;
    const inGroups = kind === "bundle" || kind === "gift";
    const scope = kind === "total" ? "all" : input.scope;
    const name = cleanText(input.name);
    const known = await this.isKnown("promotions", id);
    const now = new Date().toISOString();
    await this.driver.batch([
      this.write("promotions", id, known, {
        name, kind, value_kind: kind === "gift" || kind === "bundle" ? "percent" : input.valueKind, value: kind === "bundle" ? 0 : input.value, buy: inGroups ? input.buy : 0, get_units: inGroups ? input.get : 0,
        scope, category_id: scope === "category" ? input.categoryId : null, reward_product_id: kind === "gift" ? input.reward!.productId : null, reward_presentation_id: kind === "gift" ? input.reward!.presentationId : null,
        min_total: kind === "total" ? input.minTotal : 0, from_day: input.fromDay, to_day: input.toDay, days: [...new Set(input.days)].sort().join(" "), active: input.active ? 1 : 0,
      }, now),
      { sql: `DELETE FROM promotion_items WHERE promotion_id = ?`, params: [id] },
      ...(scope === "products" ? input.items : []).map((item, position) => insertRow("promotion_items", {
        id: crypto.randomUUID(), promotion_id: id, position, product_id: item.productId, presentation_id: item.presentationId,
      }, now, this.deviceId)),
      this.access.log(known ? "promotion_changed" : "promotion_new", id, { name }, by, now),
    ]);
  }

  /** Finished sales keep what it took off and its name. */
  async removePromotion(id: string): Promise<void> {
    await this.remove("promotions", id, "promotion_removed");
  }

  // Lists of prices

  lists(): Promise<PriceList[]> {
    return this.driver.all<PriceList>(`SELECT id, name, percent FROM price_lists WHERE deleted_at IS NULL ORDER BY created_at, id`);
  }

  async saveList(input: PriceListInput, id: string): Promise<void> {
    const by = this.access.need("promotions");
    if (Object.keys(checkPriceList(input)).length) throw new StoreError("invalid");
    const known = await this.isKnown("price_lists", id);
    const now = new Date().toISOString();
    const name = cleanText(input.name);
    await this.driver.batch([this.write("price_lists", id, known, { name, percent: input.percent }, now), this.access.log(known ? "list_changed" : "list_new", id, { name }, by, now)]);
  }

  /** Whoever had it goes back to the usual prices. */
  async removeList(id: string): Promise<void> {
    await this.remove("price_lists", id, "list_removed", ["customers", "open_sales"].map((table) => ({ sql: `UPDATE ${table} SET price_list_id = NULL WHERE price_list_id = ?`, params: [id] })));
  }

  // Other prices of one product

  async specials(productId: string): Promise<Specials> {
    const [byQuantity, inLists] = await Promise.all([
      this.driver.all<QuantityPrice>(`SELECT min_quantity AS minQuantity, price FROM quantity_prices WHERE product_id = ? ORDER BY min_quantity`, [productId]),
      this.driver.all<Specials["inLists"][number]>(`SELECT x.list_id AS listId, x.presentation_id AS presentationId, x.price FROM list_prices x JOIN price_lists l ON l.id = x.list_id AND l.deleted_at IS NULL
        WHERE x.product_id = ? ORDER BY l.created_at, l.id`, [productId]),
    ]);
    return { byQuantity, inLists };
  }

  /** Replaces them all: everything or nothing. */
  async saveSpecials(productId: string, { byQuantity, inLists }: Specials): Promise<void> {
    const by = this.access.need("products");
    const keys = inLists.map((one) => `${one.listId} ${one.presentationId ?? ""}`);
    if (!byQuantity.every(isQuantityPriceValid) || !inLists.every(({ price }) => isQuantityPriceValid({ minQuantity: 1, price }))
      || new Set(byQuantity.map((one) => one.minQuantity)).size !== byQuantity.length || new Set(keys).size !== keys.length) throw new StoreError("invalid");
    const [product] = await this.driver.all<{ name: string }>(`SELECT name FROM products WHERE id = ? AND deleted_at IS NULL`, [productId]);
    if (!product) throw new StoreError("not_found");
    const now = new Date().toISOString();
    await this.driver.batch([
      { sql: `DELETE FROM quantity_prices WHERE product_id = ?`, params: [productId] },
      { sql: `DELETE FROM list_prices WHERE product_id = ?`, params: [productId] },
      ...byQuantity.map((one) => insertRow("quantity_prices", { id: crypto.randomUUID(), product_id: productId, min_quantity: one.minQuantity, price: one.price }, now, this.deviceId)),
      ...inLists.map((one) => insertRow("list_prices", { id: crypto.randomUUID(), list_id: one.listId, product_id: productId, presentation_id: one.presentationId, price: one.price }, now, this.deviceId)),
      this.access.log("specials_changed", productId, { name: product.name }, by, now),
    ]);
  }

  // Helpers

  private async isKnown(table: "promotions" | "price_lists", id: string): Promise<boolean> {
    const [row] = await this.driver.all<{ removed: number }>(`SELECT deleted_at IS NOT NULL AS removed FROM ${table} WHERE id = ?`, [id]);
    if (row?.removed) throw new StoreError("not_found");
    return row !== undefined;
  }

  private write(table: string, id: string, known: boolean, values: Record<string, SqlValue>, now: string): Statement {
    if (!known) return insertRow(table, { id, ...values }, now, this.deviceId);
    const row = { ...values, updated_at: now, device_id: this.deviceId };
    return { sql: `UPDATE ${table} SET ${Object.keys(row).map((column) => `${column} = ?`).join(", ")} WHERE id = ?`, params: [...Object.values(row), id] };
  }

  private async remove(table: "promotions" | "price_lists", id: string, kind: "promotion_removed" | "list_removed", more: Statement[] = []): Promise<void> {
    const by = this.access.need("promotions");
    const [row] = await this.driver.all<{ name: string }>(`SELECT name FROM ${table} WHERE id = ? AND deleted_at IS NULL`, [id]);
    if (!row) throw new StoreError("not_found");
    const now = new Date().toISOString();
    await this.driver.batch([
      { sql: `UPDATE ${table} SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ?`, params: [now, now, this.deviceId, id] }, ...more,
      this.access.log(kind, id, row, by, now),
    ]);
  }
}
