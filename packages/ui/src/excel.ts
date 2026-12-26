import {
  getCurrency, PRODUCT_COLUMNS, RATE_DECIMALS, UNITS, writeSpreadsheet, type Amount, type Cell, type ProductColumn, type Sheet, type SheetWords,
} from "@cruzventa/core";
import type { BillsExport, ExportKind, SalesExport, Store } from "@cruzventa/db";
import { fileText } from "./backup.ts";
import { CATALOGS, type MessageKey, type Translate } from "./i18n/index.ts";
import { XLSX, type SharedFile } from "./platform.ts";

const money = (value: number | null, currency: string): Amount | null => (value === null ? null : { value, decimals: getCurrency(currency).decimals, money: true });
const quantity = (value: number | null): Amount | null => (value === null ? null : { value, decimals: 3 });
const whole = (value: number): Amount => ({ value, decimals: 0 });
const rate = (value: number | null): Amount | null => (value === null ? null : { value, decimals: RATE_DECIMALS });

type Column<Row> = readonly [title: MessageKey, width: number, cell: (row: Row) => Cell, text?: "text"];
/** A table, saying for each column its title, its width and what it has. */
function tableOf<Row>(t: Translate, name: MessageKey, rows: readonly Row[], columns: ReadonlyArray<Column<Row>>): Sheet {
  return { name: t(name), columns: columns.map(([title, width, , text]) => ({ title: t(title), width, text: text === "text" })), rows: rows.map((row) => columns.map(([, , cell]) => cell(row))) };
}

/** How the columns and the units are called in every language, so a file made in one is read in another. */
export function sheetWords(): SheetWords {
  const all = (key: MessageKey) => Object.values(CATALOGS).flatMap((catalog) => catalog[key].split("|"));
  return {
    columns: Object.fromEntries(PRODUCT_COLUMNS.map((column) => [column, [...all(`sheet_${column}`), ...all(`sheet_${column}_words`)]])) as unknown as Record<ProductColumn, string[]>,
    units: UNITS.map((unit) => ({ unit, words: [...all(`unit_${unit}`), unit, ...all(`unit_${unit}_words`)] })),
  };
}

const PRODUCT_WIDTHS: Record<ProductColumn, number> = { name: 34, code: 18, category: 18, price: 12, cost: 12, tax: 14, unit: 12, stock: 12, minStock: 12 };

/** An empty table to fill, with a second sheet that explains each column. */
function template(t: Translate, taxes: readonly string[]): Sheet[] {
  const optional = (column: ProductColumn) => column !== "name" && column !== "price";
  return [
    { name: t("products"), columns: PRODUCT_COLUMNS.map((column) => ({ title: t(`sheet_${column}`), width: PRODUCT_WIDTHS[column], text: column === "code" })), rows: [] },
    {
      name: t("sheet_help"), columns: [{ title: t("sheet_help_column"), width: 16 }, { title: t("sheet_help_what"), width: 80 }],
      rows: PRODUCT_COLUMNS.map((column) => [t(`sheet_${column}`), `${optional(column) ? `${t("sheet_help_optional")} ` : ""}${t(`sheet_${column}_help`, {
        units: UNITS.map((unit) => t(`unit_${unit}`)).join(", "), taxes: taxes.join(", ") || t("sheet_no_taxes"),
      })}`]),
    },
  ];
}

async function productSheets(store: Store, t: Translate, currency: string): Promise<Sheet[]> {
  const { products, presentations } = await store.exports.products();
  const cells: Record<ProductColumn, (row: (typeof products)[number]) => Cell> = {
    name: (row) => row.name, code: (row) => row.code, category: (row) => row.category, price: (row) => money(row.price, currency), cost: (row) => money(row.cost || null, currency),
    tax: (row) => row.tax, unit: (row) => t(`unit_${row.unit}` as MessageKey), stock: (row) => quantity(row.stock), minStock: (row) => quantity(row.minStock),
  };
  return [
    tableOf(t, "products", products, [
      ...PRODUCT_COLUMNS.map((column): Column<(typeof products)[number]> => [`sheet_${column}`, PRODUCT_WIDTHS[column], cells[column], column === "code" ? "text" : undefined]),
      // At cost, as it is worth to the business. What is below zero is not there.
      ["sheet_stock_value", 16, (row) => (row.stock === null || !row.cost ? null : money(Math.round((Math.max(0, row.stock) * row.cost) / 1000), currency))],
    ]),
    ...(presentations.length ? [tableOf(t, "presentations", presentations, [
      ["sheet_name", 34, (row) => row.product], ["sheet_presentation", 18, (row) => row.name], ["sheet_contains", 12, (row) => quantity(row.units)], ["sheet_price", 12, (row) => money(row.price, currency)],
      ["sheet_code", 18, (row) => row.code, "text"],
    ])] : []),
  ];
}

const yes = (t: Translate, value: number) => (value ? t("yes") : null);

function salesSheets(t: Translate, { sales, lines, payments, refunds }: SalesExport): Sheet[] {
  return [
    tableOf(t, "nav_sales", sales, [
      ["sheet_sale", 10, (row) => whole(row.number)], ["sheet_date", 18, (row) => ({ at: row.at })], ["total", 14, (row) => money(row.total, row.currency)], ["sheet_currency", 10, (row) => row.currency],
      ["sheet_tax_in", 12, (row) => money(row.tax, row.currency)], ["discount", 12, (row) => money(row.discount, row.currency)], ["refunds", 14, (row) => money(row.refunded, row.currency)], ["sheet_cancelled", 11, (row) => yes(t, row.cancelled)],
      ["method_cash", 14, (row) => money(row.cash, row.currency)], ["method_card", 14, (row) => money(row.card, row.currency)], ["method_transfer", 15, (row) => money(row.transfer, row.currency)], ["rounding", 11, (row) => money(row.rounding, row.currency)],
      ["exchange_rate", 14, (row) => rate(row.exchangeRate)], ["sheet_second_currency", 16, (row) => row.secondCurrency], ["report_by_person", 16, (row) => row.by], ["customer", 24, (row) => row.customer], ["sale_note", 30, (row) => row.note],
    ]),
    tableOf(t, "sheet_sold", lines, [
      ["sheet_sale", 10, (row) => whole(row.number)], ["sheet_date", 18, (row) => ({ at: row.at })], ["report_by_product", 34, (row) => row.name], ["sheet_presentation", 16, (row) => row.presentation], ["sheet_quantity", 10, (row) => quantity(row.quantity)],
      ["sheet_price", 12, (row) => money(row.price, row.currency)], ["discount", 12, (row) => money(row.discount, row.currency)], ["sheet_tax_in", 12, (row) => money(row.tax, row.currency)], ["total", 14, (row) => money(row.total, row.currency)],
      ["sheet_cost_total", 14, (row) => money(row.cost, row.currency)], ["sheet_currency", 10, (row) => row.currency],
    ]),
    tableOf(t, "sheet_payments", payments, [
      ["sheet_sale", 10, (row) => whole(row.number)], ["sheet_date", 18, (row) => ({ at: row.at })], ["sheet_kind", 12, (row) => t(row.kind === "change" ? "change" : "received")], ["report_by_method", 15, (row) => t(`method_${row.method}`)],
      ["amount", 14, (row) => money(row.kind === "change" ? -row.amount : row.amount, row.currency)], ["sheet_currency", 10, (row) => row.currency], ["exchange_rate", 14, (row) => (row.currency === row.baseCurrency ? null : rate(row.exchangeRate))],
      ["sheet_in_main", 20, (row) => money(row.kind === "change" ? -row.base : row.base, row.baseCurrency)], ["pay_reference", 20, (row) => row.reference, "text"],
    ]),
    tableOf(t, "sheet_refunds", refunds, [
      ["sheet_sale", 10, (row) => whole(row.number)], ["sheet_date", 18, (row) => ({ at: row.at })], ["sheet_kind", 18, (row) => t(`activity_${row.kind}`)], ["total", 14, (row) => money(row.total, row.baseCurrency)], ["sheet_currency", 10, (row) => row.baseCurrency],
      ["sheet_tax_in", 12, (row) => money(row.tax, row.baseCurrency)], ["sheet_cash_back", 16, (row) => money(row.amount, row.currency)], ["sheet_cash_currency", 18, (row) => row.currency],
      ["sheet_other_back", 22, (row) => row.backMethod && money(row.backAmount, row.backCurrency!)], ["sheet_other_way", 20, (row) => row.backMethod && t(`method_${row.backMethod}`)], ["sheet_reason", 20, (row) => t(`refund_${row.reason}` as MessageKey)],
      ["sale_note", 30, (row) => row.note], ["sheet_by", 16, (row) => row.by],
    ]),
  ];
}

function billSheets(t: Translate, { bills, lines, payments }: BillsExport, expense: (category: string) => string): Sheet[] {
  const kind = (row: { kind: string }) => t(row.kind === "purchase" ? "activity_purchase" : "activity_expense");
  return [
    tableOf(t, "bills", bills, [
      ["sheet_date", 18, (row) => ({ at: row.at })], ["sheet_kind", 11, kind], ["supplier", 26, (row) => row.supplier], ["sheet_expense", 20, (row) => row.category && expense(row.category)], ["sale_note", 28, (row) => row.note], ["sheet_document", 18, (row) => row.document, "text"],
      ["total", 14, (row) => money(row.total, row.currency)], ["sheet_currency", 10, (row) => row.currency], ["exchange_rate", 14, (row) => (row.currency === row.baseCurrency ? null : rate(row.exchangeRate))], ["sheet_in_main", 20, (row) => money(row.baseTotal, row.baseCurrency)],
      ["sheet_owed", 14, (row) => money(row.owed, row.currency)], ["sheet_due", 14, (row) => row.dueDay], ["sheet_cancelled", 11, (row) => yes(t, row.cancelled)],
    ]),
    tableOf(t, "sheet_bought", lines, [
      ["sheet_date", 18, (row) => ({ at: row.at })], ["supplier", 26, (row) => row.supplier], ["sheet_document", 18, (row) => row.document, "text"], ["report_by_product", 34, (row) => row.name], ["sheet_presentation", 16, (row) => row.presentation],
      ["sheet_quantity", 10, (row) => quantity(row.quantity)], ["total", 14, (row) => money(row.total, row.currency)], ["sheet_currency", 10, (row) => row.currency], ["sheet_cancelled", 11, (row) => yes(t, row.cancelled)],
    ]),
    tableOf(t, "sheet_payments", payments, [
      ["sheet_date", 18, (row) => ({ at: row.at })], ["sheet_kind", 11, kind], ["supplier", 26, (row) => row.supplier], ["sale_note", 28, (row) => row.note], ["sheet_document", 18, (row) => row.document, "text"], ["amount", 14, (row) => money(row.amount, row.currency)],
      ["sheet_currency", 10, (row) => row.currency], ["sheet_from", 18, (row) => t(row.source === "drawer" ? "nav_cash" : "sheet_from_other")], ["sheet_undone", 11, (row) => yes(t, row.undone)],
    ]),
  ];
}

/** Reads by parts, so a long time does not arrive all in one piece. */
async function inParts<T extends object>(marks: readonly string[], read: (from: string, to: string) => Promise<T>): Promise<T> {
  let all: T | null = null;
  for (let n = 1; n < marks.length; n++) {
    const next = await read(marks[n - 1]!, marks[n]!);
    all = all === null ? next : Object.fromEntries(Object.entries(next).map(([key, rows]) => [key, (all as Record<string, unknown[]>)[key]!.concat(rows as unknown[])])) as T;
  }
  return all!;
}

const excelFile = async (name: string, sheets: readonly Sheet[]): Promise<SharedFile> => ({ name: `${name}.xlsx`, type: XLSX, data: await writeSpreadsheet(sheets) });

export async function templateFile(t: Translate, taxes: readonly string[]): Promise<SharedFile> {
  return excelFile(fileText(t("import_template_file")), template(t, taxes));
}

export async function exportFile(what: ExportKind, { store, t, currency, business, marks, dates, expense }: {
  store: Store; t: Translate; currency: string; business: string; marks: readonly string[];
  /** The days it covers, to put them in its name. */
  dates: string;
  expense(category: string): string;
}): Promise<SharedFile> {
  const sheets = what === "products" ? await productSheets(store, t, currency)
    : what === "sales" ? salesSheets(t, await inParts(marks, (from, to) => store.exports.sales(from, to)))
      : what === "bills" ? billSheets(t, await inParts(marks, (from, to) => store.exports.bills(from, to)), expense)
        : [tableOf(t, "customers", await store.exports.customers(currency), [
          ["product_name", 30, (row) => row.name], ["business_phone", 18, (row) => row.phone, "text"], ["supplier_notes", 34, (row) => row.notes], ["sheet_count", 12, (row) => whole(row.count)], ["customer_total", 16, (row) => money(row.total, currency)],
          ["sheet_currency", 10, () => currency], ["sheet_last", 18, (row) => row.lastAt && { at: row.lastAt }],
        ])];
  return excelFile(`${fileText(t(`export_${what}`))} ${fileText(business)} ${dates}`.trim(), sheets);
}

