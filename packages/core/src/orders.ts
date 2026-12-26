import { isDay } from "./bills.ts";
import type { Issue } from "./models.ts";
import type { Minor } from "./money.ts";
import { leftToPay, referenceIssue, type Method, type Tender } from "./payment.ts";
import { roundCash, type CashTerms } from "./sale.ts";
import { cleanText } from "./text.ts";

/** A sale kept for later with its prices. A quote only says them; the other two also keep the products aside. */
export const ORDER_KINDS = ["quote", "order", "layaway"] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
export type OrderState = "open" | "done" | "cancelled";

export interface OrderInput {
  kind: OrderKind;
  customerId: string | null;
  /** Until when the prices of a quote are good, when an order is delivered, or the last day of a layaway. */
  day: string | null;
  /** Where to take it. Only for an order. */
  place: string;
  note: string;
}
export function checkOrder({ kind, customerId, day, place, note }: OrderInput): { customerId?: Issue; day?: Issue; place?: Issue; note?: Issue } {
  return {
    ...(kind !== "quote" && !customerId && { customerId: "customer_required" as const }),
    ...(day !== null && !isDay(day) && { day: "day_invalid" as const }),
    ...(cleanText(place).length > 200 && { place: "text_too_long" as const }),
    ...(cleanText(note).length > 200 && { note: "text_too_long" as const }),
  };
}

/** Nobody takes a quote back to a quote: once the products are kept aside, it stays that way or it is cancelled. */
export const canBecome = (from: OrderKind, to: OrderKind): boolean => from === to || to !== "quote";

/** Money received before the sale exists. */
export interface Advance {
  method: Method;
  /** In the main currency, with the exchange rate of its day. */
  base: Minor;
}
/** What is still missing. After paying in cash, less than what coins can count is nothing. */
export function orderLeft(total: Minor, advances: readonly Advance[], cashRounding: Minor): Minor {
  const rest = total - advances.reduce((sum, one) => sum + one.base, 0);
  if (rest <= 0) return 0;
  return advances.some((one) => one.method === "cash") && roundCash(rest, cashRounding) === 0 ? 0 : rest;
}
/** The most that can be received in some way: exactly what finishes it. Null when it cannot be counted. */
export const mostToReceive = (left: Minor, terms: CashTerms, method: Method, currency: string): Minor | null => leftToPay(left, terms, [], method, currency);

export function isAdvanceValid(left: Minor, terms: CashTerms, { method, currency, amount, reference }: Tender): boolean {
  const known = currency === terms.baseCurrency || currency === terms.secondCurrency;
  const most = known ? mostToReceive(left, terms, method, currency) : null;
  return most !== null && Number.isSafeInteger(amount) && amount > 0 && amount <= most && !referenceIssue(method, reference);
}
