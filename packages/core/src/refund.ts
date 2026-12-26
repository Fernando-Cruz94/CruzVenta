import type { Issue } from "./models.ts";
import { divideRounded, type Minor } from "./money.ts";
import { cashDue, dueInSecond, QUANTITY_SCALE, type Amounts, type CashTerms } from "./sale.ts";
import { sellsParts, type Unit } from "./stock.ts";
import { cleanText } from "./text.ts";

export const REFUND_REASONS = ["mistake", "regret", "damaged", "other"] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

/** A line of a finished sale and how much of it already came back. */
export interface SoldLine extends Amounts {
  quantity: number;
  returned: number;
}
export interface ReturnedLine {
  line: SoldLine;
  /** What comes back now. */
  quantity: number;
}

const share = (amount: Minor, part: number, whole: number) => Number(divideRounded(BigInt(amount) * BigInt(part), BigInt(whole)));

/** The value of what comes back. Returning a line little by little adds up to exactly what it cost. */
export function returnedAmounts({ line, quantity }: ReturnedLine): Amounts {
  const of = (amount: Minor) => share(amount, line.returned + quantity, line.quantity) - share(amount, line.returned, line.quantity);
  return { total: of(line.total), tax: of(line.tax) };
}

export const isReturnValid = ({ line, quantity }: ReturnedLine): boolean =>
  Number.isSafeInteger(quantity) && quantity > 0 && line.returned + quantity <= line.quantity;

/** Half a pound can come back; half a bottle cannot. */
export const returnsParts = (line: { quantity: number; unit: Unit; presentationName: string | null }): boolean =>
  line.quantity % QUANTITY_SCALE !== 0 || (sellsParts(line.unit) && !line.presentationName);

/**
 * The cash to give back, in the currency chosen and with the terms of the sale. It is worked out over everything
 * returned so far, so rounding many small returns never gives back more than what was paid.
 */
export function refundCash(before: Minor, now: Minor, terms: CashTerms, currency: string): Minor | null {
  const due = (total: Minor): Minor | null => {
    const base = cashDue(total, terms.cashRounding);
    return currency === terms.baseCurrency ? base : currency === terms.secondCurrency ? dueInSecond(base, terms) : null;
  };
  const [first, last] = [due(before), due(before + now)];
  return first === null || last === null ? null : Math.max(0, last - first);
}

export function refundNoteIssue(reason: RefundReason, note: string): Issue | undefined {
  const clean = cleanText(note);
  if (!REFUND_REASONS.includes(reason)) throw new RangeError("Unknown reason");
  return clean.length > 200 ? "text_too_long" : reason === "other" && !clean ? "note_required" : undefined;
}
