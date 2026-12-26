import {
  CATEGORY_COLORS, cleanText, codeVariants, searchText,
  type Business, type Minor, type ProductRow, type RowIssue, type RowProblem, type Unit,
} from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { costOf, insertRow, saveOnce, stockOf } from "./rows.ts";

/** More than this in one file would be too slow on a phone. */
export const MAX_IMPORT = 10_000;

export interface ProductChange {
  row: number;
  name: string;
  /** Null when it is new or stays the same. */
  price: { from: Minor; to: Minor } | null;
}
/** What would happen with a file, before saving anything. */
export interface ImportPreview {
  created: ProductChange[];
  changed: ProductChange[];
  /** Rows that say what is already saved. */
  same: number;
  problems: RowProblem[];
  /** New categories. */
  categories: string[];
  /** Products whose stock is already followed: the one in the file is not used. */
  stockIgnored: number;
}

interface Known {
  id: string;
  name: string;
  search: string;
  code: string | null;
  categoryId: string | null;
  taxId: string | null;
  cost: Minor;
  price: Minor;
  unit: Unit;
  minStock: number | null;
  tracked: number;
}
interface Planned extends Omit<Known, "tracked" | "search"> {
  isNew: boolean;
  /** Starts to be followed with this. Null leaves it as it is. */
  stock: number | null;
  /** The id of its first movement. */
  moveId: string;
}

/** Products from a file: read, compared with the catalog, shown and only then saved, all at once. */
export class ProductImport {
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

  async preview(rows: readonly ProductRow[]): Promise<ImportPreview> {
    this.access.need("excel");
    return (await this.plan(rows)).preview;
  }

  /** Saves the rows without problems: everything or nothing. The same id never saves twice. */
  async save(id: string, rows: readonly ProductRow[]): Promise<void> {
    const by = this.access.need("excel");
    await saveOnce(this.driver, `SELECT 1 FROM activity WHERE subject_id = ? AND kind = 'import'`, id, async () => {
      const { products, categories, preview } = await this.plan(rows);
      if (!products.length) throw new StoreError("invalid");
      const now = new Date().toISOString();
      const fresh = products.filter((one) => one.isNew);
      const old = products.filter((one) => !one.isNew);
      const starting = products.filter((one) => one.stock !== null);
      const stamp = [now, this.deviceId];
      // Each list travels as one text, so thousands of products need only a few statements.
      const field = (name: string) => `json_extract(j.value, '$.${name}')`;
      const statement = (list: readonly Planned[], sql: string, before: string[] = []): Statement[] =>
        (list.length ? [{ sql, params: [...before, JSON.stringify(list.map((one) => ({ ...one, search: searchText(one.name) })))] }] : []);
      return [
        ...categories.map(({ id: categoryId, name, color }) => insertRow("categories", { id: categoryId, name, color }, now, this.deviceId)),
        ...statement(fresh, `INSERT INTO products (id, name, name_search, code, category_id, tax_id, cost, price, unit, min_stock, created_at, updated_at, device_id)
          SELECT ${["id", "name", "search", "code", "categoryId", "taxId", "cost", "price", "unit", "minStock"].map(field).join(", ")}, ?, ?, ? FROM json_each(?) j`, [now, ...stamp]),
        ...statement(old, `UPDATE products SET ${([["name", "name"], ["name_search", "search"], ["code", "code"], ["category_id", "categoryId"], ["tax_id", "taxId"], ["cost", "cost"], ["price", "price"],
          ["unit", "unit"], ["min_stock", "minStock"]] as const).map(([column, name]) => `${column} = ${field(name)}`).join(", ")}, updated_at = ?, device_id = ?
          FROM json_each(?) j WHERE products.id = ${field("id")}`, stamp),
        ...statement(starting, `INSERT INTO stock_movements (id, product_id, kind, note, quantity, cost, currency, created_at, updated_at, device_id)
          SELECT ${field("moveId")}, p.id, 'initial', '', ${field("stock")} - ${stockOf("p.id")}, NULLIF(p.cost, 0), (SELECT base_currency FROM business WHERE deleted_at IS NULL LIMIT 1), ?, ?, ?
          FROM json_each(?) j JOIN products p ON p.id = ${field("id")} WHERE p.tracked = 0`, [now, ...stamp]),
        // Like when it is done by hand: an unfinished count has to count them again.
        ...statement(starting, `DELETE FROM stock_count_items WHERE product_id IN (SELECT ${field("id")} FROM json_each(?) j) AND count_id IN (SELECT id FROM stock_counts WHERE finished_at IS NULL)`),
        ...statement(starting, `UPDATE products SET tracked = 1 WHERE id IN (SELECT ${field("id")} FROM json_each(?) j)`),
        this.access.log("import", id, { created: preview.created.length, changed: preview.changed.length }, by, now),
      ];
    });
  }

  private async plan(rows: readonly ProductRow[]) {
    if (rows.length > MAX_IMPORT) throw new StoreError("too_many");
    if (!(await this.business())) throw new StoreError("invalid");
    const [catalog, boxes, groups, taxes] = await Promise.all([
      this.driver.all<Known>(`SELECT id, name, name_search AS search, code, category_id AS categoryId, tax_id AS taxId, ${costOf("products")} AS cost, price, unit, min_stock AS minStock, MAX(tracked, EXISTS (SELECT 1 FROM combo_items c WHERE c.combo_id = products.id)) AS tracked FROM products WHERE deleted_at IS NULL ORDER BY rowid`),
      this.driver.all<{ code: string }>(`SELECT v.code FROM product_presentations v JOIN products p ON p.id = v.product_id WHERE v.deleted_at IS NULL AND p.deleted_at IS NULL AND v.code IS NOT NULL`),
      this.driver.all<{ id: string; name: string }>(`SELECT id, name FROM categories WHERE deleted_at IS NULL`),
      this.driver.all<{ id: string; name: string }>(`SELECT id, name FROM taxes WHERE deleted_at IS NULL`),
    ]);
    const byCode = new Map(catalog.flatMap((one) => (one.code === null ? [] : [[one.code, one] as const])));
    const byName = new Map<string, Known[]>();
    for (const one of catalog) byName.set(one.search, [...(byName.get(one.search) ?? []), one]);
    const boxCodes = new Set(boxes.map((one) => one.code));
    const categoryIds = new Map(groups.map((one) => [searchText(one.name), one.id]));
    const taxIds = new Map(taxes.map((one) => [searchText(one.name), one.id]));

    const products: Planned[] = [];
    const categories: Array<{ id: string; name: string; color: string }> = [];
    const preview: ImportPreview = { created: [], changed: [], same: 0, problems: [], categories: [], stockIgnored: 0 };
    /** The row that already used a code, a product or a new name. */
    const codes = new Map<string, number>();
    const used = new Map<string, number>();
    const names = new Map<string, { row: number; hasCode: boolean }>();

    for (const written of rows) {
      const row = { ...written, name: cleanText(written.name ?? "") || null, code: cleanText(written.code ?? "") || null };
      const problem = (issue: RowIssue, detail: string | number = "") => { preview.problems.push({ row: row.row, name: row.name ?? row.code ?? "", issue, detail: String(detail) }); };
      if (row.problem) {
        preview.problems.push(row.problem);
        continue;
      }
      const variants = row.code === null ? [] : codeVariants(row.code);
      const search = searchText(row.name ?? "");
      const repeated = variants.map((code) => codes.get(code)).find((one) => one !== undefined);
      if (repeated !== undefined) { problem("code_repeated", repeated); continue; }
      if (variants.some((code) => boxCodes.has(code))) { problem("code_presentation", row.code!); continue; }
      const alike = search ? byName.get(search) ?? [] : [];
      let known = variants.map((code) => byCode.get(code)).find((one) => one !== undefined);
      if (!known && row.code === null && alike.length > 1) { problem("name_twice"); continue; }
      if (!known && row.code === null) known = alike[0];
      // One written down without a code gets it now. With another code nobody can tell whether it is the same one.
      if (!known && row.code !== null && alike.length) {
        const free = alike.filter((one) => one.code === null);
        if (free.length > 1) { problem("name_twice"); continue; }
        if (!free.length) { problem("name_other_code", alike[0]!.code!); continue; }
        known = free[0];
      }
      const before = known && used.get(known.id);
      if (before !== undefined) { problem("name_repeated", before); continue; }
      const twin = known ? undefined : names.get(search);
      if (twin && !(twin.hasCode && row.code !== null)) { problem("name_repeated", twin.row); continue; }
      if (!known && row.name === null) { problem("name_required"); continue; }
      if (!known && row.price === null) { problem("price_required"); continue; }
      const taxId = row.tax === null ? known?.taxId ?? null : taxIds.get(searchText(row.tax));
      if (taxId === undefined) { problem("tax_unknown", row.tax!); continue; }
      const startsStock = !known?.tracked && (row.stock !== null || row.badStock !== null);
      if (startsStock && row.badStock !== null) { problem("stock_invalid", row.badStock); continue; }

      for (const code of variants) codes.set(code, row.row);
      if (known) used.set(known.id, row.row);
      else names.set(search, { row: row.row, hasCode: row.code !== null });
      let categoryId = known?.categoryId ?? null;
      if (row.category !== null) {
        const key = searchText(row.category);
        if (!categoryIds.has(key)) {
          const id = crypto.randomUUID();
          categoryIds.set(key, id);
          categories.push({ id, name: cleanText(row.category), color: CATEGORY_COLORS[(groups.length + categories.length) % CATEGORY_COLORS.length]! });
        }
        categoryId = categoryIds.get(key)!;
      }
      const next = {
        // The same code read with or without its first zero is the same code.
        name: row.name ?? known!.name, code: known?.code ?? row.code, categoryId, taxId, cost: row.cost ?? known?.cost ?? 0, price: row.price ?? known!.price,
        unit: row.unit ?? known?.unit ?? "unit", minStock: row.minStock ?? known?.minStock ?? null,
      };
      if (known?.tracked && (row.stock !== null || row.badStock !== null)) preview.stockIgnored++;
      const stock = startsStock ? row.stock : null;
      const isSame = known && stock === null && (Object.keys(next) as Array<keyof typeof next>).every((key) => next[key] === known[key]);
      if (isSame) { preview.same++; continue; }
      const change = { row: row.row, name: next.name, price: known && known.price !== next.price ? { from: known.price, to: next.price } : null };
      (known ? preview.changed : preview.created).push(change);
      products.push({ ...next, id: known?.id ?? crypto.randomUUID(), isNew: !known, stock, moveId: crypto.randomUUID() });
    }
    preview.categories = categories.map((one) => one.name);
    return { products, categories, preview };
  }
}
