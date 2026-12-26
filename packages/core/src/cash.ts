import { getCurrency } from "./currencies.ts";
import { MAX_MINOR, type Minor } from "./money.ts";
import type { Issue, Issues } from "./models.ts";
import { cleanText } from "./text.ts";

export const MOVEMENT_REASONS = { in: ["change", "owner", "other"], out: ["supplier", "owner", "other"] } as const;
export type MovementKind = keyof typeof MOVEMENT_REASONS;
/** The last three are written by the program: they belong to an exchange, to an expense or to something cancelled. */
export type MovementReason = (typeof MOVEMENT_REASONS)[MovementKind][number] | "exchange" | "expense" | "undo";

export const MAX_PIECES = 99_999;

export interface Money {
  currency: string;
  amount: Minor;
}
/** How many bills or coins of one value there are. */
export interface Pieces {
  value: Minor;
  quantity: number;
}
export interface CashCount {
  currency: string;
  pieces: Pieces[];
  /** Money that is not in the list of bills and coins. */
  other: Minor;
}

export const isCashAmount = (amount: number): boolean => Number.isSafeInteger(amount) && amount >= 0 && amount <= MAX_MINOR;

/** Bills and coins worth counting, from the biggest to the smallest, in the smallest unit. */
export function denominations(currency: string): Minor[] {
  const { decimals, bills, coins } = getCurrency(currency);
  return [...new Set([...bills, ...coins])].map((value) => Math.round(value * 10 ** decimals)).sort((a, b) => b - a);
}

/** Null when a quantity is not valid or the sum does not fit. */
export function countTotal({ pieces, other }: Pick<CashCount, "pieces" | "other">): Minor | null {
  if (!isCashAmount(other)) return null;
  let total = other;
  for (const { value, quantity } of pieces) {
    if (!Number.isSafeInteger(value) || value <= 0 || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > MAX_PIECES) return null;
    total += value * quantity;
    if (total > MAX_MINOR) return null;
  }
  return total;
}

export interface MovementInput extends Money {
  kind: MovementKind;
  reason: MovementReason;
  note: string;
}

const noteIssue = (note: string): Issue | undefined => (cleanText(note).length > 200 ? "text_too_long" : undefined);

export function checkMovement({ kind, reason, amount, note }: MovementInput): Issues<MovementInput> {
  const issues: Issues<MovementInput> = {};
  if (!isCashAmount(amount) || amount === 0) issues.amount = "amount_required";
  if (!(MOVEMENT_REASONS[kind] as readonly string[]).includes(reason)) issues.reason = "note_required";
  const long = noteIssue(note);
  if (long) issues.note = long;
  else if (reason === "other" && !cleanText(note)) issues.note = "note_required";
  return issues;
}

/** An exchange takes money out in one currency and puts it back in another. */
export function checkExchange(out: Money, into: Money): { out?: Issue; into?: Issue } {
  return {
    ...((!isCashAmount(out.amount) || out.amount === 0) && { out: "amount_required" as const }),
    ...((!isCashAmount(into.amount) || into.amount === 0) && { into: "amount_required" as const }),
  };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const dayOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Open since another day. A shift that only crossed midnight is not forgotten. */
export function isShiftForgotten(openedAt: string, now: Date): boolean {
  const opened = new Date(openedAt);
  return dayOf(opened) < dayOf(now) && now.getTime() - opened.getTime() >= 12 * HOUR;
}

/** Whole days without a copy outside the device, or null when it is too soon to remind. */
export function daysWithoutCopy(copiedAt: string | null, firstSaleAt: string | null, now: Date): number | null {
  const since = copiedAt ?? firstSaleAt;
  if (!since || !firstSaleAt) return null;
  const days = Math.floor((now.getTime() - new Date(since).getTime()) / DAY);
  return days >= (copiedAt ? 7 : 3) ? days : null;
}
