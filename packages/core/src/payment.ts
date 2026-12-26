import { findCurrency } from "./currencies.ts";
import type { Issue } from "./models.ts";
import { MAX_MINOR, type Minor } from "./money.ts";
import { cashDue, changeInSecond, dueInSecond, inBase, roundCash, settleCash, type CashPayment, type CashTerms } from "./sale.ts";
import { cleanText } from "./text.ts";

export const METHODS = ["cash", "card", "transfer"] as const;
/** Cards and transfers are only written down: the program never charges them. */
export type Method = (typeof METHODS)[number];
export type OtherMethod = Exclude<Method, "cash">;

/** One of the ways a sale is paid. A sale can have several. */
export interface Tender {
  method: Method;
  currency: string;
  amount: Minor;
  /** What helps to find it later at the bank. Never the number of a card. */
  reference: string;
}
export interface SalePayment {
  tenders: readonly Tender[];
  /** Change always comes out of the cash. */
  changeCurrency: string;
}
export interface Settlement {
  /** What is still needed, in the main currency. */
  missing: Minor;
  change: Minor;
  changeBase: Minor;
  /** Always the sum of the tenders - changeBase - total. */
  rounding: Minor;
  /** What each tender is worth in the main currency, in the same order. */
  bases: Minor[];
}
export const MAX_TENDERS = 10;

/** The most common sale: paid in cash, in one currency. */
export const inCash = ({ currency, received, changeCurrency }: CashPayment): SalePayment =>
  ({ tenders: [{ method: "cash", currency, amount: received, reference: "" }], changeCurrency });

/** A card number has a check digit, so writing one by mistake can be noticed. */
function looksLikeCardNumber(text: string): boolean {
  const digits = text.replace(/[\s.-]/g, "");
  if (!/^\d{13,19}$/.test(digits)) return false;
  const sum = [...digits].reverse().reduce((all, digit, n) => {
    const value = Number(digit) * (n % 2 ? 2 : 1);
    return all + (value > 9 ? value - 9 : value);
  }, 0);
  return sum % 10 === 0;
}
export function referenceIssue(method: Method, reference: string): Issue | undefined {
  const clean = cleanText(reference);
  return clean.length > 60 ? "text_too_long" : method === "card" && looksLikeCardNumber(clean) ? "card_number" : undefined;
}

const sumOf = (values: Array<Minor | null>): Minor | null =>
  values.reduce((all: Minor | null, one) => (all === null || one === null ? null : all + one), 0);

/** The exact amount of one more tender that would finish the sale. Only cash is rounded. Null when it cannot be counted. */
export function leftToPay(total: Minor, terms: CashTerms, tenders: readonly Tender[], method: Method, currency: string): Minor | null {
  const worth = (isCash: boolean) => sumOf(tenders.filter((one) => (one.method === "cash") === isCash).map((one) => inBase(one.amount, one.currency, terms)));
  const [cash, other] = [worth(true), worth(false)];
  if (cash === null || other === null) return null;
  const rest = Math.max(0, total - other);
  const due = cashDue(rest, terms.cashRounding);
  const isEnough = cash >= rest ? other > 0 || cash >= due : cash > 0 && cash >= due;
  const left = isEnough ? 0 : (method === "cash" ? due : rest) - cash;
  return currency === terms.baseCurrency ? Math.max(0, left) : dueInSecond(Math.max(0, left), terms);
}

/** Works out a payment made in one or several ways. Null when it cannot be counted, or when something in it is not needed. */
export function settle(total: Minor, terms: CashTerms, { tenders, changeCurrency }: SalePayment): Settlement | null {
  const known = (code: string) => findCurrency(code) && (code === terms.baseCurrency || code === terms.secondCurrency);
  if (!tenders.length || tenders.length > MAX_TENDERS || !known(changeCurrency)) return null;
  const isValid = ({ method, currency, amount, reference }: Tender) => METHODS.includes(method) && known(currency)
    && Number.isSafeInteger(amount) && amount >= 0 && amount <= MAX_MINOR && (amount > 0 || (tenders.length === 1 && method === "cash")) && !referenceIssue(method, reference);
  if (!tenders.every(isValid)) return null;
  const bases: Minor[] = [];
  for (const one of tenders) {
    const base = inBase(one.amount, one.currency, terms);
    if (base === null) return null;
    bases.push(base);
  }

  // Nobody gets change from a card, so it can never go over what is left.
  let rest = total;
  for (const [n, one] of tenders.entries()) {
    if (one.method === "cash") continue;
    const needed = one.currency === terms.baseCurrency ? rest : dueInSecond(rest, terms);
    if (rest <= 0 || needed === null || one.amount > needed) return null;
    rest = Math.max(0, rest - bases[n]!);
  }
  const cash = tenders.filter((one) => one.method === "cash");
  const got = tenders.reduce((sum, one, n) => (one.method === "cash" ? sum + bases[n]! : sum), 0);
  const isMixed = cash.length < tenders.length;
  if (isMixed && cash.length > 0 && rest === 0) return null;

  const done = (change: Minor, changeBase: Minor): Settlement =>
    ({ missing: 0, change, changeBase, rounding: bases.reduce((sum, base) => sum + base, 0) - changeBase - total, bases });
  if (!cash.length) return rest > 0 ? { ...done(0, 0), missing: rest, rounding: 0 } : done(0, 0);
  const due = cashDue(rest, terms.cashRounding);
  if (got < due) {
    // With a card the rest does not have to be a round number.
    return isMixed && got >= rest ? done(0, 0) : { ...done(0, 0), missing: due - got, rounding: 0 };
  }
  if (cash.length === 1) {
    const single = settleCash(rest, terms, { currency: cash[0]!.currency, received: cash[0]!.amount, changeCurrency });
    return single && single.missing === 0 ? done(single.change, single.changeBase) : null;
  }
  const change = changeCurrency === terms.baseCurrency ? roundCash(got - due, terms.cashRounding) : changeInSecond(got - due, terms);
  const changeBase = change === null ? null : inBase(change, changeCurrency, terms);
  return change === null || changeBase === null ? null : done(change, changeBase);
}
