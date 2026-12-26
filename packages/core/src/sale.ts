import { findCurrency, getCurrency } from "./currencies.ts";
import { baseToSecond, divideRounded, MAX_MINOR, RATE_SCALE, secondToBase, TAX_SCALE, taxOf, type Minor } from "./money.ts";
import { cleanText } from "./text.ts";

/** Quantities are integers too: 1 unit is QUANTITY_SCALE. */
export const QUANTITY_SCALE = 1_000;
export const MAX_QUANTITY = 9_999 * QUANTITY_SCALE;

export interface SaleItem {
  price: Minor;
  quantity: number;
  /** Percentage times TAX_SCALE. */
  taxRate: number;
}
export interface Amounts {
  /** What the customer pays, tax included. */
  total: Minor;
  tax: Minor;
}

export function lineAmounts({ price, quantity, taxRate }: SaleItem, taxIncluded: boolean): Amounts {
  const gross = Number(divideRounded(BigInt(price) * BigInt(quantity), BigInt(QUANTITY_SCALE)));
  const tax = taxOf(gross, taxRate, taxIncluded);
  return { total: taxIncluded ? gross : gross + tax, tax };
}

export interface DiscountInput {
  kind: "amount" | "percent";
  /** Money, or a percentage times TAX_SCALE. */
  value: number;
}
/** It was given for one exact total. If the sale changes it does not count, so nobody can add things to it later. */
export interface Discount extends DiscountInput {
  gross: Minor;
}

export const isDiscountValid = ({ kind, value }: DiscountInput, gross: Minor): boolean =>
  Number.isSafeInteger(value) && value > 0 && value <= (kind === "amount" ? gross : 100 * TAX_SCALE);

/** What a discount takes off a total. */
export function discountAmount(discount: Discount | null, gross: Minor): Minor {
  if (!discount || discount.gross !== gross || !isDiscountValid(discount, gross)) return 0;
  return discount.kind === "amount" ? discount.value : Number(divideRounded(BigInt(gross) * BigInt(discount.value), BigInt(100 * TAX_SCALE)));
}

export interface DiscountedAmounts extends Amounts {
  /** What the line would cost without it is total + discount. */
  discount: Minor;
}

/** Shares the discount among the lines in proportion, to the last cent. */
export function discountedLines(items: readonly SaleItem[], taxIncluded: boolean, off: Minor): DiscountedAmounts[] {
  const gross = saleAmounts(items, taxIncluded).total;
  if (off === 0) return items.map((item) => ({ ...lineAmounts(item, taxIncluded), discount: 0 }));
  const upTo = (total: Minor) => Number(divideRounded(BigInt(off) * BigInt(total), BigInt(gross)));
  let before = 0;
  return items.map((item) => {
    const line = lineAmounts(item, taxIncluded);
    const discount = upTo(before + line.total) - upTo(before);
    before += line.total;
    const total = line.total - discount;
    return { total, tax: taxOf(total, item.taxRate, true), discount };
  });
}

/** The sum of the lines, so the parts always match the whole. */
export function saleAmounts(items: readonly SaleItem[], taxIncluded: boolean): Amounts {
  return items.reduce<Amounts>((sum, item) => {
    const line = lineAmounts(item, taxIncluded);
    return { total: sum.total + line.total, tax: sum.tax + line.tax };
  }, { total: 0, tax: 0 });
}

export function isSaleValid(items: readonly SaleItem[], taxIncluded: boolean): boolean {
  return items.length > 0
    && items.every(({ quantity }) => Number.isSafeInteger(quantity) && quantity > 0 && quantity <= MAX_QUANTITY)
    && saleAmounts(items, taxIncluded).total <= MAX_MINOR;
}

/** The part of the business setup that decides how cash is counted. */
export interface CashTerms {
  baseCurrency: string;
  secondCurrency: string | null;
  exchangeRate: number | null;
  /** Smallest amount of the main currency used in cash. Zero turns rounding off. */
  cashRounding: Minor;
}
export interface CashPayment {
  currency: string;
  received: Minor;
  changeCurrency: string;
}
export interface CashResult {
  /** The total after cash rounding, in the main currency. */
  due: Minor;
  /** What is still needed, in the currency of the payment. */
  missing: Minor;
  /** In the currency chosen for the change. */
  change: Minor;
  receivedBase: Minor;
  changeBase: Minor;
  /** What rounding added or took away: always receivedBase - changeBase - total. */
  rounding: Minor;
}

export function roundCash(amount: Minor, step: Minor): Minor {
  return step > 0 ? Number(divideRounded(BigInt(amount), BigInt(step))) * step : amount;
}

/** Rounding never turns a sale into a gift. */
export function cashDue(total: Minor, step: Minor): Minor {
  return total > 0 ? Math.max(step, roundCash(total, step)) : 0;
}

/** Null when the amount does not fit in what the program can count. */
function convert(work: () => Minor): Minor | null {
  try {
    const value = work();
    return value <= MAX_MINOR ? value : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function converter({ baseCurrency, secondCurrency, exchangeRate }: CashTerms) {
  if (secondCurrency === null || exchangeRate === null) return null;
  const base = getCurrency(baseCurrency).decimals;
  const second = getCurrency(secondCurrency).decimals;
  return {
    toBase: (amount: Minor) => secondToBase(amount, exchangeRate, second, base),
    toSecond: (amount: Minor) => baseToSecond(amount, exchangeRate, second, base),
  };
}

/** What an amount of either currency is worth in the main one. */
export const inBase = (amount: Minor, currency: string, terms: CashTerms): Minor | null =>
  currency === terms.baseCurrency ? amount : convert(() => converter(terms)!.toBase(amount));

/** What an amount of the main currency is worth in the second one. */
export const baseToSecondNearest = (amount: Minor, terms: CashTerms): Minor | null => convert(() => converter(terms)!.toSecond(amount));

/** The smallest payment in the second currency that covers an amount of the main one. */
export function dueInSecond(due: Minor, terms: CashTerms): Minor | null {
  const rate = converter(terms);
  if (!rate) return null;
  return convert(() => {
    const nearest = rate.toSecond(due);
    return rate.toBase(nearest) >= due ? nearest : nearest + 1;
  });
}

/** The most that can be given back in the second currency without giving too much. */
export function changeInSecond(excess: Minor, terms: CashTerms): Minor | null {
  const rate = converter(terms);
  if (!rate) return null;
  return convert(() => {
    const nearest = rate.toSecond(excess);
    return rate.toBase(nearest) <= excess ? nearest : nearest - 1;
  });
}

/**
 * Works out a cash payment in either currency. Null when it cannot be counted:
 * an unknown currency, an invalid amount or one that is too big.
 */
export function settleCash(total: Minor, terms: CashTerms, payment: CashPayment): CashResult | null {
  const { currency, received, changeCurrency } = payment;
  const known = (code: string) => findCurrency(code) && (code === terms.baseCurrency || code === terms.secondCurrency);
  if (!known(currency) || !known(changeCurrency)) return null;
  if (!Number.isSafeInteger(received) || received < 0 || received > MAX_MINOR) return null;

  const rate = converter(terms);
  const paysBase = currency === terms.baseCurrency;
  const changesBase = changeCurrency === terms.baseCurrency;
  const due = cashDue(total, terms.cashRounding);
  const needed = paysBase ? due : dueInSecond(due, terms);
  const receivedBase = paysBase ? received : convert(() => rate!.toBase(received));
  if (needed === null || receivedBase === null) return null;
  if (received < needed) return { due, missing: needed - received, change: 0, receivedBase, changeBase: 0, rounding: 0 };

  const excess = Math.max(0, receivedBase - due);
  const change = changesBase ? roundCash(excess, terms.cashRounding)
    : paysBase ? changeInSecond(excess, terms) : received - needed;
  if (change === null) return null;
  const changeBase = changesBase ? change : rate!.toBase(change);
  return { due, missing: 0, change, receivedBase, changeBase, rounding: receivedBase - changeBase - total };
}

/** Main currency units per unit of `currency`, times RATE_SCALE. */
export const rateOf = (currency: string, terms: CashTerms): number =>
  currency === terms.baseCurrency ? RATE_SCALE : terms.exchangeRate!;

export interface FreeItemInput {
  name: string;
  price: Minor;
}

/** A line that is not in the catalog needs an amount; its name can wait. */
export function checkFreeItem({ name, price }: FreeItemInput): { name?: "name_too_long"; price?: "price_required" } {
  return {
    ...(cleanText(name).length > 80 && { name: "name_too_long" as const }),
    ...(!(Number.isSafeInteger(price) && price > 0 && price <= MAX_MINOR) && { price: "price_required" as const }),
  };
}

/** Rounding steps worth offering for a currency, in its smallest unit. */
export function roundingSteps(currency: string): Minor[] {
  return getCurrency(currency).decimals === 0
    ? [5, 10, 50, 100, 500, 1_000]
    : [5, 10, 25, 50, 100, 500, 1_000, 5_000, 10_000];
}
