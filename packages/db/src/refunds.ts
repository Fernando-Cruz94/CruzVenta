import {
  baseToSecond, cleanText, divideRounded, getCurrency, inBase, isReturnValid, rateOf, refundCash, refundNoteIssue, returnedAmounts,
  type Business, type CashTerms, type Minor, type OtherMethod, type RefundReason,
} from "@cruzventa/core";
import type { Access } from "./access.ts";
import type { SqlDriver, Statement } from "./driver.ts";
import { StoreError } from "./errors.ts";
import { insertRow, moveStock, OPEN_SHIFT, saveOnce } from "./rows.ts";
import type { Points } from "./points.ts";
import type { SaleDetail } from "./sales.ts";

export interface RefundItem {
  lineId: string;
  quantity: number;
  /** It came back, but it cannot be sold again. */
  damaged: boolean;
}
/** A card or an account the money can go back to. */
export interface BackTo {
  method: OtherMethod;
  currency: string;
}
/** What went back there, or what still can. `base` is its value in the main currency of the sale. */
export interface MoneyBack extends BackTo {
  amount: Minor;
  base: Minor;
}
export interface RefundInput {
  /** A cancellation takes back everything that is left of the sale. */
  kind: "cancel" | "return";
  reason: RefundReason;
  note: string;
  /** Of the cash. */
  currency: string;
  /** Sends back that way as much as was paid that way, and the rest in cash. Left out, all is cash. */
  back?: BackTo | null;
  /** Ignored when cancelling. */
  items: RefundItem[];
}
export interface Refund extends Omit<RefundInput, "items" | "back"> {
  id: string;
  createdAt: string;
  by: string | null;
  total: Minor;
  /** The cash that was given back, in `currency`. */
  amount: Minor;
  back: MoneyBack | null;
  items: RefundItem[];
}

/** Money goes back with the exchange rate of the sale, whatever the rate is today. */
export const refundTerms = (sale: SaleDetail, business: Business): CashTerms => ({
  baseCurrency: sale.baseCurrency, secondCurrency: sale.secondCurrency, exchangeRate: sale.exchangeRate,
  cashRounding: business.baseCurrency === sale.baseCurrency ? business.cashRounding : 0,
});

export const itemsLeft = (sale: SaleDetail): RefundItem[] =>
  sale.lines.filter((line) => line.returned < line.quantity).map((line) => ({ lineId: line.id, quantity: line.quantity - line.returned, damaged: false }));

/** What was paid with cards and transfers and did not go back yet. */
export function backOptions(sale: SaleDetail): MoneyBack[] {
  const options: MoneyBack[] = [];
  const add = ({ method, currency }: BackTo, amount: Minor, base: Minor) => {
    const known = options.find((one) => one.method === method && one.currency === currency);
    if (known) Object.assign(known, { amount: known.amount + amount, base: known.base + base });
    else options.push({ method, currency, amount, base });
  };
  for (const { method, currency, amount, baseAmount } of sale.payments) if (method !== "cash") add({ method, currency }, amount, baseAmount);
  for (const { back } of sale.refunds) if (back) add(back, -back.amount, -back.base);
  return options.filter((one) => one.amount > 0);
}

/** What a refund is worth and what has to be handed over. Null when it is not possible. */
export function refundAmounts(sale: SaleDetail, items: readonly RefundItem[], business: Business, currency: string, to: BackTo | null = null): { total: Minor; tax: Minor; amount: Minor; back: MoneyBack | null } | null {
  const found = items.map((item) => ({ line: sale.lines.find((line) => line.id === item.lineId)!, quantity: item.quantity }));
  if (!items.length || new Set(items.map((item) => item.lineId)).size !== items.length || found.some((one) => !one.line || !isReturnValid(one))) return null;
  const sum = found.map(returnedAmounts).reduce((all, one) => ({ total: all.total + one.total, tax: all.tax + one.tax }), { total: 0, tax: 0 });
  const terms = refundTerms(sale, business);
  const option = to && backOptions(sale).find((one) => one.method === to.method && one.currency === to.currency);
  if (to && !option) return null;
  const back = option ? partOf(option, sum.total, terms) : null;
  const inCash = sale.refunds.reduce((all, refund) => all + refund.total - (refund.back ? Math.min(refund.total, refund.back.base) : 0), 0);
  const amount = refundCash(inCash, sum.total - (back ? Math.min(sum.total, back.base) : 0), terms, currency);
  return amount === null ? null : { ...sum, amount, back };
}

/** As much of a value as fits in what was paid that way. */
function partOf(option: MoneyBack, value: Minor, terms: CashTerms): MoneyBack | null {
  if (value >= option.base) return option;
  if (option.currency === terms.baseCurrency) return value > 0 ? { ...option, amount: value, base: value } : null;
  const decimals = (code: string) => getCurrency(code).decimals;
  const amount = Math.min(option.amount, baseToSecond(value, terms.exchangeRate!, decimals(option.currency), decimals(terms.baseCurrency)));
  return amount > 0 ? { ...option, amount, base: value } : null;
}

/** Cancellations and returns. The sale is never touched: the money and the products move the other way. */
export class Refunds {
  private readonly driver: SqlDriver;
  private readonly deviceId: string;
  private readonly access: Access;
  private readonly points: Points;
  private readonly getBusiness: () => Promise<Business | null>;
  private readonly getSale: (id: string) => Promise<SaleDetail | null>;

  constructor(driver: SqlDriver, deviceId: string, access: Access, points: Points, getBusiness: () => Promise<Business | null>, getSale: (id: string) => Promise<SaleDetail | null>) {
    this.driver = driver;
    this.deviceId = deviceId;
    this.access = access;
    this.points = points;
    this.getBusiness = getBusiness;
    this.getSale = getSale;
  }

  /**
   * Saves it completely or not at all, and only once for each id.
   * `expectedAmount` and `expectedBack` are the cash and the rest that the person saw: if something else was returned meanwhile, nothing is saved.
   */
  async save(id: string, saleId: string, input: RefundInput, expectedAmount: Minor, expectedBack: Minor = 0): Promise<SaleDetail> {
    const by = this.access.need("refund");
    if (refundNoteIssue(input.reason, input.note)) throw new StoreError("invalid");
    await saveOnce(this.driver, `SELECT 1 FROM refunds WHERE id = ?`, id, async () => {
      const [sale, business, shifts] = await Promise.all([this.getSale(saleId), this.getBusiness(), this.driver.all<{ id: string }>(OPEN_SHIFT, [this.deviceId])]);
      if (!sale || !business) throw new StoreError("not_found");
      const left = itemsLeft(sale);
      if (!left.length) throw new StoreError("already_returned");
      if (!shifts[0]) throw new StoreError("no_shift");
      const items = input.kind === "cancel" ? left : input.items;
      const amounts = refundAmounts(sale, items, business, input.currency, input.back);
      if (!amounts) throw new StoreError("invalid");
      const { back } = amounts;
      if (amounts.amount !== expectedAmount || (back?.amount ?? 0) !== expectedBack) throw new StoreError("sale_changed");

      const terms = refundTerms(sale, business);
      const now = new Date().toISOString();
      return [
        insertRow("refunds", {
          id, sale_id: saleId, shift_id: shifts[0].id, kind: input.kind, reason: input.reason, note: cleanText(input.note), total: amounts.total, tax: amounts.tax,
          method: "cash", currency: input.currency, exchange_rate: rateOf(input.currency, terms), amount: amounts.amount,
          base_amount: inBase(amounts.amount, input.currency, terms)!,
          back_method: back?.method ?? null, back_currency: back?.currency ?? null, back_amount: back?.amount ?? 0, back_base: back?.base ?? 0,
        }, now, this.deviceId),
        ...items.flatMap((item) => this.line(id, sale, item, now)),
        ...await this.points.ofRefund(id, sale, sale.total - sale.refunded - amounts.total, left.every((one) => items.some((item) => item.lineId === one.lineId && item.quantity === one.quantity)), now),
        this.access.log(input.kind, saleId, back ? { amount: amounts.total, currency: sale.baseCurrency } : { amount: amounts.amount, currency: input.currency }, by, now),
      ];
    });
    return (await this.getSale(saleId))!;
  }

  private line(refundId: string, sale: SaleDetail, item: RefundItem, now: string): Statement[] {
    const line = sale.lines.find((one) => one.id === item.lineId)!;
    const lineId = crypto.randomUUID();
    const saved = insertRow("refund_lines", {
      id: lineId, refund_id: refundId, sale_line_id: line.id, quantity: item.quantity, ...returnedAmounts({ line, quantity: item.quantity }), damaged: item.damaged ? 1 : 0,
    }, now, this.deviceId);
    if (!line.productId) return [saved];
    const back = BigInt(item.quantity) * BigInt(line.stockQuantity);
    if (back % BigInt(line.quantity) !== 0n) throw new StoreError("invalid");
    /** Counted from the start, so what comes back little by little adds up to what went out. */
    const until = (quantity: number, returned: number) => Number(divideRounded(BigInt(quantity) * BigInt(returned), BigInt(line.quantity)));
    const products = line.parts.length
      ? line.parts.map((part) => ({ productId: part.productId, quantity: until(part.quantity, line.returned + item.quantity) - until(part.quantity, line.returned) }))
      : [{ productId: line.productId, quantity: Number(back / BigInt(line.quantity)) }];
    return [saved, ...products.flatMap(({ productId, quantity }) => this.moveBack({ productId, refundLineId: lineId }, quantity, item.damaged, now))];
  }

  private moveBack(move: { productId: string; refundLineId: string }, quantity: number, damaged: boolean, now: string): Statement[] {
    const params = [quantity];
    return [
      moveStock({ ...move, kind: "refund", quantity: { sql: "?", params } }, crypto.randomUUID(), now, this.deviceId),
      ...(damaged ? [moveStock({ ...move, kind: "waste", reason: "damaged", quantity: { sql: "-?", params } }, crypto.randomUUID(), now, this.deviceId)] : []),
    ];
  }
}
