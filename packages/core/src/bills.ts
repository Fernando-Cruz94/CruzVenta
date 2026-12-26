import { denominations } from "./cash.ts";
import { findCurrency, getCurrency } from "./currencies.ts";
import type { Issue } from "./models.ts";
import { divideRounded, MAX_MINOR, RATE_SCALE, type Minor } from "./money.ts";
import { baseToSecondNearest, inBase, QUANTITY_SCALE, type CashTerms } from "./sale.ts";
import { MAX_STOCK, stockQuantity } from "./stock.ts";
import { cleanText } from "./text.ts";

/** What the shop has to pay: goods to sell, or an expense like the light or the rent. */
export type BillKind = "purchase" | "expense";
/** Where the money came from. Only the drawer is counted by the program. */
export const SOURCES = ["drawer", "other"] as const;
export type Source = (typeof SOURCES)[number];

export interface SupplierInput {
  name: string;
  phone: string;
  notes: string;
}
export interface Supplier extends SupplierInput {
  id: string;
}

export function checkSupplier({ name, phone, notes }: SupplierInput): Partial<Record<keyof SupplierInput, Issue>> {
  const clean = cleanText(name);
  return {
    ...(!clean ? { name: "name_required" as const } : clean.length > 80 && { name: "name_too_long" as const }),
    ...(cleanText(phone).length > 40 && { phone: "text_too_long" as const }),
    ...(cleanText(notes).length > 200 && { notes: "text_too_long" as const }),
  };
}

export interface PurchaseLineInput {
  id: string;
  productId: string;
  /** Null when it was bought by its own unit. */
  presentationId: string | null;
  /** Of that presentation, times QUANTITY_SCALE. */
  quantity: number;
  /** What the whole line cost, in the currency of the bill. Zero for what came as a gift. */
  total: Minor;
  /** The product starts to have stock with this purchase. */
  startStock: boolean;
  /** The day it expires, when it was written down. */
  expires?: string | null;
}

/** What a unit cost, in the main currency. Something that was paid for never costs zero, because zero means unknown. */
export function unitCost(total: Minor, stock: number, currency: string, terms: CashTerms): Minor | null {
  if (total === 0) return null;
  const isBase = currency === terms.baseCurrency;
  if (!isBase && (currency !== terms.secondCurrency || !terms.exchangeRate)) return null;
  const top = BigInt(total) * BigInt(QUANTITY_SCALE) * (isBase ? 1n : BigInt(terms.exchangeRate!) * 10n ** BigInt(getCurrency(terms.baseCurrency).decimals));
  const cost = divideRounded(top, BigInt(stock) * (isBase ? 1n : BigInt(RATE_SCALE) * 10n ** BigInt(getCurrency(currency).decimals)));
  return cost > BigInt(MAX_MINOR) ? null : Math.max(1, Number(cost));
}

/** How much of the product a line brings, or null when the quantity makes no sense. */
export function lineStock(quantity: number, units: number): number | null {
  if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > MAX_STOCK) return null;
  const stock = stockQuantity(quantity, units);
  return stock !== null && stock > 0 && stock <= MAX_STOCK ? stock : null;
}

/** From what each one cost to what they all cost. */
export const lineTotal = (each: Minor, quantity: number): Minor | null => {
  const total = divideRounded(BigInt(each) * BigInt(quantity), BigInt(QUANTITY_SCALE));
  return total <= BigInt(MAX_MINOR) ? Number(total) : null;
};
export const eachOf = (total: Minor, quantity: number): Minor | null => {
  if (quantity <= 0) return null;
  const each = divideRounded(BigInt(total) * BigInt(QUANTITY_SCALE), BigInt(quantity));
  return each <= BigInt(MAX_MINOR) ? Number(each) : null;
};

export const isBillTotal = (total: number): boolean => Number.isSafeInteger(total) && total >= 0 && total <= MAX_MINOR;

/** The currencies a bill can be paid in: its own and, when their rate is known, the ones in use. */
export function payCurrencies(currency: string, { baseCurrency, secondCurrency }: Pick<CashTerms, "baseCurrency" | "secondCurrency">): string[] {
  const inUse = [baseCurrency, ...(secondCurrency ? [secondCurrency] : [])];
  return inUse.includes(currency) ? [currency, ...inUse.filter((code) => code !== currency)] : [currency];
}

const exchanged = (amount: Minor, from: string, to: string, terms: CashTerms): Minor | null =>
  from === to ? amount : to === terms.baseCurrency ? inBase(amount, from, terms) : baseToSecondNearest(amount, terms);

/** What finishes a bill when it is paid in that currency. */
export function amountToFinish(left: Minor, billCurrency: string, currency: string, terms: CashTerms): Minor | null {
  const amount = exchanged(left, billCurrency, currency, terms);
  return amount === null ? null : left > 0 ? Math.max(1, amount) : 0;
}

/** How much of the bill a payment covers, in the currency of the bill. Null when it is too much, too little or not a payment. */
export function settledBy(left: Minor, billCurrency: string, { currency, amount }: { currency: string; amount: Minor }, terms: CashTerms): Minor | null {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !findCurrency(currency) || !payCurrencies(billCurrency, terms).includes(currency)) return null;
  const full = amountToFinish(left, billCurrency, currency, terms);
  if (full === null || left <= 0 || amount > full) return null;
  if (amount === full) return left;
  const settled = exchanged(amount, currency, billCurrency, terms);
  return settled === null || settled <= 0 ? null : Math.min(settled, left);
}

/** Null when it is not a real day. */
export const isDay = (text: string): boolean => {
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text)?.map(Number) ?? [];
  if (!y || !m || !d) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};
/** Whole days from one day to another: negative when it is already past. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
/** How soon something has to be paid to warn about it. */
export const SOON_DAYS = 7;

export const monthOf = (day: string): string => day.slice(0, 7);
const monthBefore = (month: string): string => {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, "0")}`;
};
/** The day of a month something repeats. The 31st is the last one in shorter months. */
export function dayInMonth(month: string, day: number): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  return `${month}-${String(Math.min(day, last)).padStart(2, "0")}`;
}
/** Months of a repeated expense nobody wrote down yet: this one, once its day comes, and the one before. */
export function monthsToWrite({ day, since }: { day: number; since: string }, done: readonly string[], today: string): string[] {
  const now = monthOf(today);
  return [monthBefore(now), now].filter((month) => month >= since && !done.includes(month) && dayInMonth(month, day) <= today);
}

/** The price that keeps the same part of the sale as profit when the cost goes up, rounded up to something people can pay. */
export function priceToKeep(price: Minor, before: Minor, now: Minor, currency: string, cashRounding: Minor): Minor | null {
  if (before <= 0 || now <= before || price <= 0) return null;
  const step = BigInt(cashRounding || denominations(currency).at(-1)!);
  const exact = BigInt(price) * BigInt(now);
  const unit = BigInt(before) * step;
  const next = ((exact + unit - 1n) / unit) * step;
  return next <= BigInt(MAX_MINOR) ? Number(next) : null;
}

/** Expenses most shops have. The owner can add others, which are saved with an id. */
export const EXPENSE_CATEGORIES = ["rent", "power", "water", "phone", "transport", "wages", "supplies", "taxes", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const isExpenseCategory = (text: string): text is ExpenseCategory => (EXPENSE_CATEGORIES as readonly string[]).includes(text);
