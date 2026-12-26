import { MAX_MINOR, parseScaled, type Minor, type NumberFormat } from "./money.ts";
import { findCurrency } from "./currencies.ts";
import type { ReadCell, ReadRow } from "./spreadsheet.ts";
import { isStockAmount, type Unit } from "./stock.ts";
import { cleanText, searchText } from "./text.ts";

export const PRODUCT_COLUMNS = ["name", "code", "category", "price", "cost", "tax", "unit", "stock", "minStock"] as const;
export type ProductColumn = (typeof PRODUCT_COLUMNS)[number];

/** Why a row cannot be saved. */
export type RowIssue =
  | "name_required" | "name_too_long" | "code_too_long" | "category_too_long" | "price_required" | "price_invalid" | "cost_invalid" | "stock_invalid" | "min_invalid"
  | "unit_unknown" | "tax_unknown" | "code_repeated" | "name_repeated" | "name_other_code" | "name_twice" | "code_presentation" | "cell_error";
export interface RowProblem {
  row: number;
  name: string;
  issue: RowIssue;
  /** What was written there. */
  detail: string;
}

/** A product as it was written in a file. Null is an empty cell, which never changes anything. */
export interface ProductRow {
  row: number;
  name: string | null;
  code: string | null;
  category: string | null;
  price: Minor | null;
  cost: Minor | null;
  tax: string | null;
  unit: Unit | null;
  /** Null as well for one that cannot be read: `badStock` has it. It only matters if it is going to be used. */
  stock: number | null;
  badStock: string | null;
  minStock: number | null;
  /** The first problem of the row, if it has one. */
  problem: RowProblem | null;
}

/** How each column and each unit can be called, in any language of the program. */
export interface SheetWords {
  columns: Record<ProductColumn, readonly string[]>;
  units: ReadonlyArray<{ unit: Unit; words: readonly string[] }>;
}

/** Titles are compared without accents, marks or what is between parentheses. */
const title = (text: string) => searchText(text.replace(/\([^)]*\)/g, " ")).replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();

/** The columns of a row of titles. Null when it is not one. */
function findColumns({ cells }: ReadRow, words: SheetWords): Map<ProductColumn, number> | null {
  const found = new Map<ProductColumn, number>();
  for (const [at, cell] of cells.entries()) {
    const text = cell?.kind === "text" ? title(cell.text) : "";
    const column = text && PRODUCT_COLUMNS.find((one) => words.columns[one].some((word) => title(word) === text));
    if (column && !found.has(column)) found.set(column, at);
  }
  return found.size > 1 && (found.has("name") || found.has("code")) ? found : null;
}

/** An integer with implied decimals. A number of Excel is rounded, as Excel shows it; a text must be clear. Null when it is not a number. */
export function readAmount(cell: NonNullable<ReadCell>, decimals: number, format: NumberFormat, currency?: string): number | null {
  if (cell.kind === "error") return null;
  if (cell.kind === "number") {
    const value = Number(cell.text) * 10 ** decimals;
    // Without the noise of the last digits, half a cent goes always to the same side.
    const rounded = Number.isFinite(value) ? Math.sign(value) * Math.round(Number(Math.abs(value).toPrecision(15))) : NaN;
    return Number.isSafeInteger(rounded) ? rounded || 0 : null;
  }
  let text = cleanText(cell.text);
  const known = currency ? findCurrency(currency) : null;
  for (const mark of known ? [known.code, known.symbol] : []) if (text.toUpperCase().startsWith(mark.toUpperCase())) text = text.slice(mark.length).trim();
  const negative = text.startsWith("-");
  const value = parseScaled(negative ? text.slice(1) : text, decimals, format);
  return value === null ? null : negative ? -value || 0 : value;
}

/** A code typed as a number can come as 7.501E+12. */
function plainText({ kind, text }: NonNullable<ReadCell>): string {
  const value = kind === "number" ? Number(text) : NaN;
  return Number.isSafeInteger(value) ? String(value) : cleanText(text);
}

/** Reads the products of a sheet. Null when no row has the titles. */
export function readProductRows(rows: readonly ReadRow[], words: SheetWords, business: { baseCurrency: string; numberFormat: NumberFormat }): ProductRow[] | null {
  const first = rows.slice(0, 20).findIndex((row) => findColumns(row, words));
  if (first < 0) return null;
  const columns = findColumns(rows[first]!, words)!;
  const { baseCurrency, numberFormat: format } = business;
  const { decimals } = findCurrency(baseCurrency)!;
  return rows.slice(first + 1).flatMap(({ number: row, cells }): ProductRow[] => {
    const cell = (column: ProductColumn) => cells[columns.get(column) ?? -1] ?? null;
    if (!PRODUCT_COLUMNS.some(cell)) return [];
    const text = (column: ProductColumn) => { const one = cell(column); return one && (plainText(one) || null); };
    const amount = (column: ProductColumn, places: number, currency?: string) => { const one = cell(column); return one && readAmount(one, places, format, currency); };
    const [name, code, category, unitText] = [text("name"), text("code"), text("category"), text("unit")];
    const [price, cost] = [amount("price", decimals, baseCurrency), amount("cost", decimals, baseCurrency)];
    const [stock, minStock] = [amount("stock", 3), amount("minStock", 3)];
    const unit = unitText === null ? null : words.units.find((one) => one.words.some((word) => title(word) === title(unitText)))?.unit ?? null;
    const isBad = (column: ProductColumn, value: number | null) => cell(column) !== null && (value === null || value < 0 || value > MAX_MINOR);
    const broken = (["name", "code", "category", "tax", "unit"] as const).find((column) => cell(column)?.kind === "error");
    const found: [RowIssue, string | null] | null = broken ? ["cell_error", text(broken)]
      : name === null && code === null ? ["name_required", ""]
        : name !== null && name.length > 80 ? ["name_too_long", ""]
          : code !== null && code.length > 64 ? ["code_too_long", code]
            : category !== null && category.length > 80 ? ["category_too_long", ""]
              : isBad("price", price) ? ["price_invalid", text("price")]
                : isBad("cost", cost) ? ["cost_invalid", text("cost")]
                  : unitText !== null && unit === null ? ["unit_unknown", unitText]
                    : cell("minStock") && !isStockAmount(minStock ?? -1) ? ["min_invalid", text("minStock")] : null;
    return [{
      row, name, code, category, price, cost, tax: text("tax"), unit, minStock,
      stock: stock !== null && isStockAmount(stock) ? stock : null, badStock: cell("stock") && !isStockAmount(stock ?? -1) ? text("stock") : null,
      problem: found && { row, name: name ?? code ?? "", issue: found[0], detail: found[1] ?? "" },
    }];
  });
}
