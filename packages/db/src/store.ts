import {
  checkBusiness, checkCategory, checkProduct, checkTax, cleanText, codeVariants, getCurrency, MAX_MINOR, newStoreCode, searchText,
  BRAND_COLORS, MODULES, readBrandColor, readModules, type BrandColor, type Business, type BusinessInput, type Category, type CategoryColor, type CategoryInput,
  type Module, type NumberFormat, type Presentation, type PresentationInput, type Product, type ProductInput, type Tax, type TaxInput,
} from "@cruzventa/core";
import { Access } from "./access.ts";
import { Bills } from "./bills.ts";
import { Cash } from "./cash.ts";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";
import { Combos } from "./combos.ts";
import { Customers } from "./customers.ts";
import { StoreError } from "./errors.ts";
import { Expiry } from "./expiry.ts";
import { Exports } from "./exports.ts";
import { ProductImport } from "./imports.ts";
import { Orders } from "./orders.ts";
import { Points } from "./points.ts";
import { Prices } from "./prices.ts";
import { Refunds } from "./refunds.ts";
import { Reports } from "./reports.ts";
import { Sales } from "./sales.ts";
import { costOf, escapeLike, forgetCounted, insertRow, marks, moveStock, reservedOf, startTracking, stockOf } from "./rows.ts";
import { migrate } from "./schema.ts";
import { Stock } from "./stock.ts";
import { Variants } from "./variants.ts";

export interface ProductQuery {
  text?: string;
  categoryId?: string | null;
  /** Only what is running out: at its minimum or with nothing left. */
  low?: boolean;
  /** Each group of variants once, as its first one that matches, with what the whole group has. */
  grouped?: boolean;
  /** Without combos, which cannot be bought or counted. */
  stocked?: boolean;
  limit: number;
  offset?: number;
}

/** A new photo, `null` to remove it, or `undefined` to leave it as it is. */
export type PhotoChange = string | null | undefined;

/** How the program looks in this business. What is left out stays as it was. */
export interface LookChange {
  logo?: PhotoChange;
  color?: BrandColor;
  modulesOff?: readonly Module[];
}
/** What a new business begins with, from a template. */
export interface Start {
  taxes: readonly TaxInput[];
  categories: readonly CategoryInput[];
  modulesOff: readonly Module[];
}
const MAX_LOGO = 500_000;

/** What a code belongs to: a product, or one of its presentations. */
export interface Found {
  product: Product;
  presentation: Presentation | null;
}

const PRODUCT_COLUMNS = `p.id, p.name, p.code, p.category_id AS categoryId, p.tax_id AS taxId, ${costOf("p")} AS cost, p.price,
  p.unit, p.min_stock AS minStock, CASE p.tracked WHEN 1 THEN ${stockOf("p.id")} END AS stock, ${reservedOf("p.id")} AS reserved,
  (SELECT COUNT(*) FROM product_presentations v WHERE v.product_id = p.id AND v.deleted_at IS NULL) AS presentationCount,
  p.group_id AS groupId, p.variant_first || COALESCE(' · ' || NULLIF(p.variant_second, ''), '') AS variant, (SELECT COUNT(*) FROM combo_items i WHERE i.combo_id = p.id) AS comboCount,
  (SELECT MIN(MAX(0, ${stockOf("x.id")} - ${reservedOf("x.id")}) / i.quantity) * 1000 FROM combo_items i JOIN products x ON x.id = i.product_id AND x.tracked = 1 WHERE i.combo_id = p.id) AS comboLeft,
  f.version AS photoVersion FROM products p LEFT JOIN product_photos f ON f.product_id = p.id`;

const PRESENTATION_COLUMNS = `id, name, units, price, code FROM product_presentations`;

export class Store {
  readonly access: Access;
  readonly refunds: Refunds;
  readonly reports: Reports;
  readonly sales: Sales;
  readonly bills: Bills;
  readonly customers: Customers;
  readonly prices: Prices;
  readonly exports: Exports;
  readonly products: ProductImport;
  readonly cash: Cash;
  readonly stock: Stock;
  readonly combos: Combos;
  readonly variants: Variants;
  readonly expiry: Expiry;
  readonly orders: Orders;
  readonly points: Points;
  private readonly driver: SqlDriver;
  private readonly deviceId: string;

  private constructor(driver: SqlDriver, deviceId: string) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = new Access(driver, deviceId);
    this.prices = new Prices(driver, deviceId, this.access, () => this.getBusiness());
    const getProduct = (id: string) => this.getProduct(id);
    this.combos = new Combos(driver, deviceId, this.access, getProduct);
    this.variants = new Variants(driver, deviceId, this.access, getProduct);
    this.expiry = new Expiry(driver, deviceId, this.access);
    this.points = new Points(driver, deviceId, this.access, () => this.getBusiness());
    this.sales = new Sales(driver, deviceId, this.access, this.prices, this.combos, this.points, () => this.getBusiness());
    this.orders = new Orders(driver, deviceId, this.access, this.sales, this.combos, () => this.getBusiness());
    this.refunds = new Refunds(driver, deviceId, this.access, this.points, () => this.getBusiness(), (id) => this.sales.get(id));
    this.reports = new Reports(driver, this.access);
    this.bills = new Bills(driver, deviceId, this.access, () => this.getBusiness());
    this.customers = new Customers(driver, deviceId, this.access);
    this.exports = new Exports(driver, this.access);
    this.products = new ProductImport(driver, deviceId, this.access, () => this.getBusiness());
    this.cash = new Cash(driver, deviceId, this.access);
    this.stock = new Stock(driver, deviceId, this.access, (text) => this.textFilter(text));
  }

  static async open(driver: SqlDriver): Promise<Store> {
    await migrate(driver);
    await driver.batch([
      { sql: `INSERT OR IGNORE INTO local_meta (key, value) VALUES ('device_id', ?)`, params: [crypto.randomUUID()] },
    ]);
    const rows = await driver.all<{ value: string }>(`SELECT value FROM local_meta WHERE key = 'device_id'`);
    const store = new Store(driver, rows[0]!.value);
    await store.access.load();
    return store;
  }

  // Preferences of this device: theme and language.

  async getPreference(key: string): Promise<string | null> {
    const rows = await this.driver.all<{ value: string }>(`SELECT value FROM local_meta WHERE key = ?`, [`pref_${key}`]);
    return rows[0]?.value ?? null;
  }

  async setPreference(key: string, value: string): Promise<void> {
    await this.driver.batch([
      { sql: `INSERT OR REPLACE INTO local_meta (key, value) VALUES (?, ?)`, params: [`pref_${key}`, value] },
    ]);
  }

  // Business

  async getBusiness(): Promise<Business | null> {
    const rows = await this.driver.all<Omit<Business, "pricesIncludeTax" | "color" | "modulesOff" | "points"> & { per: number | null; value: number | null; pricesIncludeTax: number; numberFormat: NumberFormat; color: string; modulesOff: string }>(
      `SELECT id, name, phone, address, base_currency AS baseCurrency, second_currency AS secondCurrency,
        exchange_rate AS exchangeRate, number_format AS numberFormat, prices_include_tax AS pricesIncludeTax,
        cash_rounding AS cashRounding, ticket_message AS ticketMessage, color, modules_off AS modulesOff, points_per AS per, point_value AS value,
        updated_at AS updatedAt FROM business WHERE deleted_at IS NULL LIMIT 1`,
    );
    if (!rows[0]) return null;
    const { per, value, ...row } = rows[0];
    return { ...row, points: per && value ? { per, value } : null, pricesIncludeTax: row.pricesIncludeTax === 1, color: readBrandColor(row.color), modulesOff: readModules(row.modulesOff) };
  }

  /** Apart from the rest: it is big, and the business is read with every sale. */
  async getLogo(): Promise<string | null> {
    return (await this.driver.all<{ logo: string | null }>(`SELECT logo FROM business WHERE deleted_at IS NULL LIMIT 1`))[0]?.logo ?? null;
  }

  async saveLook({ logo, color, modulesOff }: LookChange): Promise<Business> {
    const by = this.access.need("settings");
    if ((logo && (!logo.startsWith("data:image/") || logo.length > MAX_LOGO)) || (color && !BRAND_COLORS.includes(color)) || modulesOff?.some((one) => !MODULES.includes(one))) throw new StoreError("invalid");
    const business = await this.getBusiness();
    if (!business) throw new StoreError("not_found");
    const changes = Object.entries({ logo, color, modules_off: modulesOff && [...new Set(modulesOff)].join(" ") }).filter(([, value]) => value !== undefined) as Array<[string, SqlValue]>;
    if (!changes.length) return business;
    await this.driver.batch([
      {
        sql: `UPDATE business SET ${changes.map(([column]) => `${column} = ?`).join(", ")}, updated_at = ?, device_id = ? WHERE id = ?`,
        params: [...changes.map(([, value]) => value), this.now(), this.deviceId, business.id],
      },
      this.access.log("settings_changed", null, {}, by),
    ]);
    return (await this.getBusiness())!;
  }

  /**
   * With products already priced, a new main currency needs `keepPriceNumbers`: 18.00 stays 18.00
   * in the new currency. Without it nothing is saved, so the caller can ask first.
   * `start` is only for a new business: it is born complete, with its taxes and categories, or not at all.
   */
  async saveBusiness(input: BusinessInput, options: { keepPriceNumbers?: boolean; start?: Start } = {}): Promise<Business> {
    const by = this.access.need("settings");
    const { start } = options;
    if (Object.keys(checkBusiness(input)).length || start?.taxes.some((one) => Object.keys(checkTax(one)).length) || start?.categories.some((one) => Object.keys(checkCategory(one)).length)) throw new StoreError("invalid");
    const current = await this.getBusiness();
    let repricing: Statement[] = [];
    if (current && current.baseCurrency !== input.baseCurrency) {
      // What was agreed with a customer, and the money received, are in the currency before.
      if ((await this.driver.all(`SELECT 1 FROM orders WHERE state = 'open' LIMIT 1`)).length) throw new StoreError("orders_open");
      if (!options.keepPriceNumbers && (await this.hasPrices())) throw new StoreError("currency_change");
      repricing = await this.repricing(current.baseCurrency, input.baseCurrency);
    }
    const values: SqlValue[] = [
      cleanText(input.name), cleanText(input.phone), cleanText(input.address), input.baseCurrency, input.secondCurrency,
      input.secondCurrency === null ? null : input.exchangeRate, input.numberFormat, input.pricesIncludeTax ? 1 : 0,
      input.cashRounding, cleanText(input.ticketMessage ?? current?.ticketMessage ?? ""),
    ];
    const now = this.now();
    await this.driver.batch([
      current
        ? {
            sql: `UPDATE business SET name = ?, phone = ?, address = ?, base_currency = ?, second_currency = ?,
              exchange_rate = ?, number_format = ?, prices_include_tax = ?, cash_rounding = ?, ticket_message = ?, updated_at = ?, device_id = ? WHERE id = ?`,
            params: [...values, now, this.deviceId, current.id],
          }
        : {
            sql: `INSERT INTO business (name, phone, address, base_currency, second_currency, exchange_rate,
              number_format, prices_include_tax, cash_rounding, ticket_message, modules_off, id, created_at, updated_at, device_id)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            params: [...values, start?.modulesOff.join(" ") ?? "", crypto.randomUUID(), now, now, this.deviceId],
          },
      ...repricing,
      ...(!current && start ? [
        ...start.taxes.map((tax) => insertRow("taxes", { id: crypto.randomUUID(), name: cleanText(tax.name), rate: tax.rate }, now, this.deviceId)),
        // One after another, so they stay in the order of the template.
        ...start.categories.map((one, n) => insertRow("categories", { id: crypto.randomUUID(), name: cleanText(one.name), color: one.color }, new Date(Date.parse(now) + n).toISOString(), this.deviceId)),
      ] : []),
      ...(!current ? [] : [current.exchangeRate !== input.exchangeRate && input.secondCurrency !== null
        ? this.access.log("rate_changed", null, { from: current.exchangeRate ?? 0, to: input.exchangeRate!, currency: input.secondCurrency }, by)
        : this.access.log("settings_changed", null, {}, by)]),
    ]);
    return (await this.getBusiness())!;
  }

  private async hasPrices(): Promise<boolean> {
    const free = `SELECT 1 FROM open_sale_lines WHERE price IS NOT NULL LIMIT 1`;
    return (await this.countProducts()) > 0 || (await this.driver.all(free)).length > 0;
  }

  /** Amounts are stored in the smallest unit, so currencies with other decimals need them rescaled. */
  private async repricing(from: string, to: string): Promise<Statement[]> {
    const shift = getCurrency(to).decimals - getCurrency(from).decimals;
    if (!shift) return [];
    const factor = 10 ** Math.abs(shift);
    const specials = [["list_prices", "price"], ["quantity_prices", "price"], ["promotions", "min_total"]] as const;
    if (shift > 0) {
      const tooBig = await this.driver.all(
        `SELECT 1 FROM products WHERE MAX(cost, price) > ? UNION ALL SELECT 1 FROM open_sale_lines WHERE price > ?
          UNION ALL SELECT 1 FROM product_presentations WHERE price > ? ${specials.map(([table, column]) => `UNION ALL SELECT 1 FROM ${table} WHERE ${column} > ?`).join(" ")}
          UNION ALL SELECT 1 FROM promotions WHERE value_kind = 'amount' AND value > ? LIMIT 1`, Array(7).fill(Math.floor(MAX_MINOR / factor)));
      if (tooBig.length) throw new StoreError("currency_prices_too_big");
    }
    const scaled = (column: string) => (shift > 0 ? `${column} * ${factor}` : `(${column} + ${factor / 2}) / ${factor}`);
    return [{
      // The rule stays only if a point is still worth less than what earns it.
      sql: `UPDATE business SET points_per = MAX(2, ${scaled("points_per")}), point_value = MAX(1, ${scaled("point_value")}) WHERE points_per IS NOT NULL`,
    }, {
      sql: `UPDATE products SET cost = ${scaled("cost")}, price = ${scaled("price")}, updated_at = ?, device_id = ?`,
      params: [this.now(), this.deviceId],
    }, {
      sql: `UPDATE product_presentations SET price = ${scaled("price")}, updated_at = ?, device_id = ?`,
      params: [this.now(), this.deviceId],
    }, {
      sql: `UPDATE promotions SET value = MAX(1, ${scaled("value")}) WHERE value_kind = 'amount' AND kind <> 'bundle'`,
    }, ...specials.map(([table, column]) => ({
      sql: `UPDATE ${table} SET ${column} = ${column === "min_total" ? `IIF(min_total = 0, 0, MAX(1, ${scaled(column)}))` : scaled(column)}, updated_at = ?, device_id = ?`, params: [this.now(), this.deviceId],
    })), {
      sql: `UPDATE open_sale_lines SET price = MAX(1, ${scaled("price")}), updated_at = ?, device_id = ? WHERE price IS NOT NULL`,
      params: [this.now(), this.deviceId],
    }];
  }

  // Taxes

  listTaxes(): Promise<Tax[]> {
    return this.driver.all<Tax>(`SELECT id, name, rate FROM taxes WHERE deleted_at IS NULL ORDER BY created_at, id`);
  }

  async saveTax(input: TaxInput, id?: string): Promise<string> {
    const by = this.access.need("settings");
    if (Object.keys(checkTax(input)).length) throw new StoreError("invalid");
    return this.saveRow("taxes", { name: cleanText(input.name), rate: input.rate }, by, id);
  }

  /** A tax in use stays: removing it would silently change what products earn. */
  async deleteTax(id: string): Promise<void> {
    const by = this.access.need("settings");
    const used = await this.driver.all(`SELECT 1 FROM products WHERE tax_id = ? AND deleted_at IS NULL LIMIT 1`, [id]);
    if (used.length) throw new StoreError("tax_in_use");
    await this.driver.batch([this.softDelete("taxes", id), this.access.log("tax_changed", id, {}, by)]);
  }

  // Categories

  listCategories(): Promise<Category[]> {
    return this.driver.all<Category>(
      `SELECT id, name, color FROM categories WHERE deleted_at IS NULL ORDER BY created_at, id`,
    );
  }

  async saveCategory(input: CategoryInput, id?: string): Promise<string> {
    const by = this.access.need("products");
    if (Object.keys(checkCategory(input)).length) throw new StoreError("invalid");
    return this.saveRow("categories", { name: cleanText(input.name), color: input.color satisfies CategoryColor }, by, id);
  }

  /** Its products are kept, without a category. */
  async deleteCategory(id: string): Promise<void> {
    const by = this.access.need("products");
    await this.driver.batch([
      {
        sql: `UPDATE products SET category_id = NULL, updated_at = ?, device_id = ? WHERE category_id = ?`,
        params: [this.now(), this.deviceId, id],
      },
      this.softDelete("categories", id),
      this.access.log("category_changed", id, {}, by),
    ]);
  }

  // Products

  async countProducts(query: Omit<ProductQuery, "limit" | "offset"> = {}): Promise<number> {
    const { where, params } = this.productFilter(query);
    const rows = await this.driver.all<{ total: number }>(`SELECT COUNT(${query.grouped ? "DISTINCT COALESCE(p.group_id, p.id)" : "*"}) AS total FROM products p ${where}`, params);
    return rows[0]!.total;
  }

  async listProducts(query: ProductQuery): Promise<Product[]> {
    const { where, params } = this.productFilter(query);
    // Most shops have no variants, and then there is nothing to put together.
    const grouped = query.grouped && (await this.driver.all(`SELECT 1 FROM product_groups LIMIT 1`)).length > 0;
    const found = await this.driver.all<Product>(
      `SELECT ${PRODUCT_COLUMNS} ${grouped ? `WHERE p.id IN (SELECT id FROM (SELECT p.id, MIN(p.variant_position) FROM products p ${where} GROUP BY COALESCE(p.group_id, p.id)))` : where}
        ORDER BY p.name_search, p.id LIMIT ? OFFSET ?`,
      [...params, query.limit, query.offset ?? 0],
    );
    if (!grouped) return found;
    const groups = await this.variants.summaries(found.flatMap((product) => product.groupId ?? []));
    // The last one of a group is shown as itself.
    return found.map((product) => {
      const group = groups.get(product.groupId ?? "");
      return group && group.count > 1 ? { ...product, group } : product;
    });
  }

  async getProduct(id: string): Promise<Product | null> {
    const rows = await this.driver.all<Product>(`SELECT ${PRODUCT_COLUMNS} WHERE p.id = ? AND p.deleted_at IS NULL`, [id]);
    return rows[0] ?? null;
  }

  presentations(productId: string): Promise<Presentation[]> {
    return this.driver.all<Presentation>(`SELECT ${PRESENTATION_COLUMNS} WHERE product_id = ? AND deleted_at IS NULL ORDER BY position, id`, [productId]);
  }

  /** What has exactly that code. */
  async findByCode(text: string): Promise<Found | null> {
    const codes = codeVariants(text);
    const [products, presentations] = await Promise.all([
      this.driver.all<Product>(`SELECT ${PRODUCT_COLUMNS} WHERE p.code IN (${marks(codes)}) AND p.deleted_at IS NULL`, codes),
      this.driver.all<Presentation & { productId: string }>(
        `SELECT product_id AS productId, ${PRESENTATION_COLUMNS} WHERE code IN (${marks(codes)}) AND deleted_at IS NULL`, codes),
    ]);
    if (products[0]) return { product: products[0], presentation: null };
    if (!presentations[0]) return null;
    const { productId, ...presentation } = presentations[0];
    const product = await this.getProduct(productId);
    return product && { product, presentation };
  }

  /** What has that exact code or, failing that, the only product that matches. */
  async findToSell(text: string): Promise<Found | null> {
    const exact = await this.findByCode(text);
    if (exact) return exact;
    const found = await this.listProducts({ text, limit: 2 });
    if (found.length === 1) return { product: found[0]!, presentation: null };
    // Several sizes of the same shirt are one thing to choose from.
    const groups = await this.listProducts({ text, limit: 2, grouped: true });
    return groups.length === 1 ? { product: groups[0]!, presentation: null } : null;
  }

  async getPhoto(productId: string): Promise<string | null> {
    const rows = await this.driver.all<{ data: string }>(`SELECT data FROM product_photos WHERE product_id = ?`, [productId]);
    return rows[0]?.data ?? null;
  }

  /** Saves the product with its photo, its presentations and its first stock: everything or nothing. */
  async saveProduct(input: ProductInput, id?: string, photo?: PhotoChange): Promise<Product> {
    const by = this.access.need("products");
    if (Object.keys(checkProduct(input)).length) throw new StoreError("invalid");
    const code = cleanText(input.code ?? "") || null;
    const presentations = input.presentations?.map((item) => ({ ...item, name: cleanText(item.name), code: cleanText(item.code ?? "") || null }));
    await this.checkCodes([code, ...(presentations ?? []).map((item) => item.code)], id, presentations === undefined);
    const before = id ? await this.getProduct(id) : null;
    if (id && !before) throw new StoreError("not_found");
    if (before?.comboCount && (input.tracked || presentations?.length)) throw new StoreError("invalid");
    // The name of a variant comes from its group.
    const name = before?.groupId ? before.name : cleanText(input.name);
    const productId = id ?? crypto.randomUUID();
    const now = this.now();
    const statements = [
      this.upsert("products", productId, !id, {
        name, name_search: searchText(name), code,
        category_id: input.categoryId, tax_id: input.taxId, cost: input.cost, price: input.price,
        ...(input.unit !== undefined && !before?.comboCount && { unit: input.unit }), ...(input.minStock !== undefined && { min_stock: input.minStock }),
      }),
      ...(presentations ? this.replacePresentations(productId, presentations, now) : []),
    ];
    if (input.tracked) {
      statements.push(
        moveStock({ productId, kind: "initial", quantity: { sql: `? - ${stockOf("p.id")}`, params: [input.startStock ?? 0] } }, crypto.randomUUID(), now, this.deviceId),
        forgetCounted(productId, true),
        startTracking(productId, now, this.deviceId));
    } else if (input.tracked === false) {
      statements.push({ sql: `UPDATE products SET tracked = 0 WHERE id = ?`, params: [productId] });
    }
    if (photo !== undefined) {
      statements.push({ sql: `DELETE FROM product_photos WHERE product_id = ?`, params: [productId] });
    }
    if (photo) {
      statements.push({
        sql: `INSERT INTO product_photos (product_id, data, version, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?)`,
        params: [productId, photo, crypto.randomUUID(), now, now, this.deviceId],
      });
    }
    const currency = (await this.getBusiness())?.baseCurrency;
    const known = before && presentations ? await this.presentations(productId) : [];
    // A box has its own price, and changing it matters as much.
    const prices = !before ? [] : [{ name, from: before.price, to: input.price }, ...(presentations ?? []).flatMap((item) => {
      const old = known.find((one) => one.id === item.id);
      return old ? [{ name: `${name} · ${item.name}`, from: old.price, to: item.price }] : [];
    })].filter(({ from, to }) => from !== to);
    statements.push(...(prices.length ? prices.map((price) => this.access.log("product_price", productId, { ...price, currency }, by, now))
      : [this.access.log(before ? "product_changed" : "product_new", productId, { name }, by, now)]));
    await this.driver.batch(statements);
    return (await this.getProduct(productId))!;
  }

  /** Changes only the prices, for example after a cost went up. */
  async setPrices(changes: ReadonlyArray<{ productId: string; presentationId: string | null; price: number }>): Promise<void> {
    const by = this.access.need("products");
    if (changes.some(({ price }) => !Number.isSafeInteger(price) || price < 0 || price > MAX_MINOR)) throw new StoreError("invalid");
    const now = this.now();
    const currency = (await this.getBusiness())?.baseCurrency;
    const statements = await Promise.all(changes.map(async ({ productId, presentationId, price }) => {
      const product = await this.getProduct(productId);
      const item = presentationId ? (await this.presentations(productId)).find((one) => one.id === presentationId) : product;
      if (!product || !item) throw new StoreError("not_found");
      return [{
        sql: `UPDATE ${presentationId ? "product_presentations" : "products"} SET price = ?, updated_at = ?, device_id = ? WHERE id = ?`, params: [price, now, this.deviceId, item.id],
      }, this.access.log("product_price", productId, { name: presentationId ? `${product.name} · ${item.name}` : product.name, from: item.price, to: price, currency }, by, now)];
    }));
    await this.driver.batch(statements.flat());
  }

  /** Gives a code to what has none. */
  async giveCodes(items: ReadonlyArray<{ productId: string; presentationId: string | null }>): Promise<void> {
    const by = this.access.need("products");
    const now = this.now();
    const statements: Statement[] = [];
    const used = new Set<string>();
    for (const { productId, presentationId } of items) {
      let code = newStoreCode();
      while (used.has(code) || (await this.findByCode(code))) code = newStoreCode();
      used.add(code);
      statements.push({
        sql: `UPDATE ${presentationId ? "product_presentations" : "products"} SET code = ?, updated_at = ?, device_id = ? WHERE id = ? AND code IS NULL AND deleted_at IS NULL`,
        params: [code, now, this.deviceId, presentationId ?? productId],
      }, this.access.log("product_changed", productId, { name: (await this.getProduct(productId))?.name }, by, now));
    }
    if (statements.length) await this.driver.batch(statements);
  }

  /** A code belongs to one thing only, counting every product and presentation. */
  private async checkCodes(all: Array<string | null>, productId: string | undefined, keepsPresentations: boolean): Promise<void> {
    const codes = all.filter((code) => code !== null);
    const seen = new Set<string>();
    for (const code of codes) {
      if (codeVariants(code).some((variant) => seen.has(variant))) throw new StoreError("code_taken", code);
      seen.add(code);
    }
    for (const code of codes) {
      const variants = codeVariants(code);
      const own = productId ?? "";
      const taken = await this.driver.all(
        `SELECT 1 FROM products WHERE code IN (${marks(variants)}) AND deleted_at IS NULL AND id <> ?
          UNION ALL SELECT 1 FROM product_presentations v JOIN products p ON p.id = v.product_id
            WHERE v.code IN (${marks(variants)}) AND v.deleted_at IS NULL AND p.deleted_at IS NULL AND v.product_id <> ? LIMIT 1`,
        [...variants, own, ...variants, keepsPresentations ? "" : own]);
      if (taken.length) throw new StoreError("code_taken", code);
    }
  }

  private replacePresentations(productId: string, items: readonly PresentationInput[], now: string): Statement[] {
    return [
      // Codes are released first, so two presentations can swap them.
      {
        sql: `UPDATE product_presentations SET code = NULL, deleted_at = ?, updated_at = ?, device_id = ? WHERE product_id = ? AND deleted_at IS NULL`,
        params: [now, now, this.deviceId, productId],
      },
      ...items.map((item, position) => ({
        sql: `INSERT INTO product_presentations (id, product_id, position, name, units, price, code, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET position = excluded.position, name = excluded.name, units = excluded.units, price = excluded.price, code = excluded.code,
            deleted_at = NULL, updated_at = excluded.updated_at, device_id = excluded.device_id WHERE product_id = excluded.product_id`,
        params: [item.id, productId, position, item.name, item.units, item.price, item.code, now, now, this.deviceId],
      })),
    ];
  }

  async deleteProduct(id: string): Promise<void> {
    const by = this.access.need("products");
    const product = await this.getProduct(id);
    const [combo] = await this.combos.using(id);
    if (combo) throw new StoreError("in_combo", combo);
    const now = this.now();
    await this.driver.batch([
      this.softDelete("products", id),
      // Its codes can be used again.
      {
        sql: `UPDATE product_presentations SET deleted_at = ?, updated_at = ?, device_id = ? WHERE product_id = ? AND deleted_at IS NULL`,
        params: [now, now, this.deviceId, id],
      },
      this.access.log("product_removed", id, { name: product?.name }, by, now),
    ]);
  }

  // Helpers

  /** Every word must be in the name or start a code. Its SQL is ready to add to a condition. */
  private textFilter(text: string): { sql: string; params: SqlValue[] } {
    const words = searchText(text).split(" ").filter(Boolean);
    return {
      sql: words.map(() => ` AND (p.name_search LIKE ? ESCAPE '\\' OR p.code LIKE ? ESCAPE '\\' OR EXISTS (
        SELECT 1 FROM product_presentations v WHERE v.product_id = p.id AND v.deleted_at IS NULL AND v.code LIKE ? ESCAPE '\\'))`).join(""),
      params: words.flatMap((word) => [`%${escapeLike(word)}%`, `${escapeLike(word)}%`, `${escapeLike(word)}%`]),
    };
  }

  private productFilter({ text = "", categoryId, low, stocked }: Omit<ProductQuery, "limit" | "offset">) {
    const found = this.textFilter(text);
    const stock = stockOf("p.id");
    return {
      where: `WHERE p.deleted_at IS NULL${categoryId ? " AND p.category_id = ?" : ""}${found.sql}${
        low ? ` AND p.tracked = 1 AND ${stock} - ${reservedOf("p.id")} <= COALESCE(p.min_stock, 0)` : ""}${stocked ? " AND NOT EXISTS (SELECT 1 FROM combo_items i WHERE i.combo_id = p.id)" : ""}`,
      params: [...(categoryId ? [categoryId] : []), ...found.params],
    };
  }

  private async saveRow(table: "taxes" | "categories", values: Record<string, SqlValue>, by: string | null, id?: string): Promise<string> {
    const rowId = id ?? crypto.randomUUID();
    await this.driver.batch([
      this.upsert(table, rowId, !id, values), this.access.log(table === "taxes" ? "tax_changed" : "category_changed", rowId, { name: String(values.name) }, by),
    ]);
    return rowId;
  }

  private upsert(table: string, id: string, isNew: boolean, values: Record<string, SqlValue>): Statement {
    const now = this.now();
    const row: Record<string, SqlValue> = { ...values, updated_at: now, device_id: this.deviceId };
    if (isNew) {
      const full = { id, created_at: now, ...row };
      const names = Object.keys(full);
      return {
        sql: `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
        params: Object.values(full),
      };
    }
    return {
      sql: `UPDATE ${table} SET ${Object.keys(row).map((name) => `${name} = ?`).join(", ")} WHERE id = ? AND deleted_at IS NULL`,
      params: [...Object.values(row), id],
    };
  }

  private softDelete(table: string, id: string): Statement {
    const now = this.now();
    return {
      sql: `UPDATE ${table} SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL`,
      params: [now, now, this.deviceId, id],
    };
  }

  private now(): string {
    return new Date().toISOString();
  }
}
