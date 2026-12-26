import { isDay } from "./bills.ts";
import type { Issue } from "./models.ts";
import { divideRounded, MAX_MINOR, TAX_SCALE, taxOf, type Minor } from "./money.ts";
import { isSaleValid, lineAmounts, MAX_QUANTITY, QUANTITY_SCALE, type Amounts, type DiscountedAmounts, type SaleItem } from "./sale.ts";
import { sellsParts, type Unit } from "./stock.ts";
import { cleanText } from "./text.ts";

/** A product as it is sold: by itself, or in one of its presentations. */
export interface SoldItem {
  productId: string;
  presentationId: string | null;
}

export interface PriceListInput {
  name: string;
  /** Percentage times TAX_SCALE taken off every price that is not written in the list. */
  percent: number;
}
export interface PriceList extends PriceListInput {
  id: string;
}
export interface ListPrice extends SoldItem {
  listId: string;
  price: Minor;
}
/** A price for each unit, from a quantity up. Only for the product by itself: a presentation already has its own price. */
export interface QuantityPrice {
  minQuantity: number;
  price: Minor;
}

export const PROMOTION_KINDS = ["off", "bundle", "gift", "total"] as const;
export type PromotionKind = (typeof PROMOTION_KINDS)[number];
export const PROMOTION_SCOPES = ["all", "category", "products"] as const;
export type PromotionScope = (typeof PROMOTION_SCOPES)[number];

export interface PromotionInput {
  name: string;
  /** off: less for each one. bundle: take `buy`, pay `get`. gift: buy `buy`, and `get` of the reward cost less. total: less for the whole sale. */
  kind: PromotionKind;
  valueKind: "percent" | "amount";
  /** Money, or a percentage times TAX_SCALE. Not used by a bundle. */
  value: number;
  buy: number;
  get: number;
  scope: PromotionScope;
  categoryId: string | null;
  items: SoldItem[];
  reward: SoldItem | null;
  /** The sale has to reach this. */
  minTotal: Minor;
  /** Days written as 2026-12-31, both included. */
  fromDay: string | null;
  toDay: string | null;
  /** From 0, Sunday, to 6. Empty for every day. */
  days: number[];
  active: boolean;
}
export interface Promotion extends PromotionInput {
  id: string;
  /** What the reward is called, to tell the person to add it. */
  rewardName: string | null;
}

/** Everything that can change a price. */
export interface PriceBook {
  lists: PriceList[];
  listPrices: ReadonlyMap<string, Minor>;
  /** By product, from the biggest quantity to the smallest. */
  quantityPrices: ReadonlyMap<string, QuantityPrice[]>;
  promotions: Promotion[];
}
export const NO_SPECIALS: PriceBook = { lists: [], listPrices: new Map(), quantityPrices: new Map(), promotions: [] };

const listKey = (listId: string, { productId, presentationId }: SoldItem) => `${listId} ${productId} ${presentationId ?? ""}`;
export function priceBook({ lists, listPrices, quantityPrices, promotions }: {
  lists: PriceList[]; listPrices: readonly ListPrice[]; quantityPrices: ReadonlyArray<QuantityPrice & { productId: string }>; promotions: Promotion[];
}): PriceBook {
  const byProduct = new Map<string, QuantityPrice[]>();
  for (const { productId, ...one } of quantityPrices) byProduct.set(productId, [...(byProduct.get(productId) ?? []), one]);
  for (const all of byProduct.values()) all.sort((a, b) => b.minQuantity - a.minQuantity);
  return { lists, promotions, quantityPrices: byProduct, listPrices: new Map(listPrices.map((one) => [listKey(one.listId, one), one.price])) };
}

const percentOf = (amount: Minor, percent: number): Minor => Number(divideRounded(BigInt(amount) * BigInt(percent), BigInt(100 * TAX_SCALE)));

/** What a list charges for something whose usual price is `price`. */
export const priceInList = (list: PriceList, item: SoldItem, price: Minor, book: Pick<PriceBook, "listPrices">): Minor =>
  book.listPrices.get(listKey(list.id, item)) ?? price - percentOf(price, list.percent);

/** A line as it is before any special price. */
export interface PricedItem extends SaleItem {
  /** Null when it is not in the catalog: then its price is the one that was written. */
  productId: string | null;
  presentationId: string | null;
  categoryId: string | null;
  unit: Unit;
}
export interface AppliedPromotion {
  id: string;
  name: string;
  amount: Minor;
}
export interface PricedLine extends Amounts {
  /** For each one, before the promotion. */
  price: Minor;
  /** The usual price, when a list or the quantity gives another one. */
  regularPrice: Minor | null;
  taxRate: number;
  /** Not taken off `total` yet. */
  promotion: AppliedPromotion | null;
}
export interface PromotionHint {
  id: string;
  name: string;
  /** How many more are needed to get it. */
  missing: number;
  /** What to add, when it is one exact thing. */
  what: string | null;
}
export interface PricedSale {
  lines: PricedLine[];
  /** For the whole sale. */
  promotion: AppliedPromotion | null;
  /** What all the promotions take off. */
  promoted: Minor;
  /** What has to be paid, before a discount given by hand. */
  total: Minor;
  hints: PromotionHint[];
}

/** The calendar day where the shop is. */
export const dayOf = (now: Date): { day: string; weekday: number } => ({
  day: `${String(now.getFullYear()).padStart(4, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`, weekday: now.getDay(),
});

export type PromotionState = "on" | "paused" | "later" | "ended" | "other_day";
export function promotionState({ active, fromDay, toDay, days }: Pick<PromotionInput, "active" | "fromDay" | "toDay" | "days">, now: Date): PromotionState {
  const { day, weekday } = dayOf(now);
  if (!active) return "paused";
  if (toDay !== null && day > toDay) return "ended";
  if (fromDay !== null && day < fromDay) return "later";
  return days.length && !days.includes(weekday) ? "other_day" : "on";
}

const isSame = (a: SoldItem, line: PricedItem) => a.productId === line.productId && a.presentationId === line.presentationId;

/** Whether a promotion counts for a line. In a category, a box is not one more unit: only a percentage makes sense for it. */
export function isInPromotion(promotion: Promotion, line: Pick<PricedItem, "productId" | "presentationId" | "categoryId">): boolean {
  if (line.productId === null || promotion.kind === "total") return false;
  if (promotion.scope === "products") return promotion.items.some((item) => isSame(item, line as PricedItem));
  if (promotion.scope === "category" && promotion.categoryId !== line.categoryId) return false;
  return line.presentationId === null || (promotion.kind === "off" && promotion.valueKind === "percent");
}

/** How many whole units a line has. What is sold by weight cannot be counted. */
const unitsOf = (line: PricedItem): number => (line.presentationId === null && sellsParts(line.unit) ? 0 : Math.floor(line.quantity / QUANTITY_SCALE));

/** What a promotion would take off, by line. Lines that only have to be paid in full are there too, with zero. */
type Effect = Map<number, Minor>;

/**
 * Works out what each line costs. Every line gets one thing only: its list or quantity price, or the promotion
 * that is best for the customer. A promotion for the whole sale comes after, over what is left.
 */
export function priceSale(items: readonly PricedItem[], taxIncluded: boolean, book: PriceBook, listId: string | null, now: Date): PricedSale {
  const list = book.lists.find((one) => one.id === listId);
  const special = items.map((line) => {
    if (line.productId === null) return line.price;
    const price = list ? priceInList(list, line as PricedItem & SoldItem, line.price, book) : line.price;
    const byQuantity = line.presentationId === null ? book.quantityPrices.get(line.productId)?.find((one) => one.minQuantity <= line.quantity)?.price : undefined;
    return byQuantity !== undefined && byQuantity < price ? byQuantity : price;
  });
  /** A promotion starts from the usual price, or from the one of a list that charges more. */
  const start = items.map((line, n) => Math.max(line.price, special[n]!));
  const amountsOf = (n: number, price: Minor, quantity = items[n]!.quantity) => lineAmounts({ price, quantity, taxRate: items[n]!.taxRate }, taxIncluded);
  const full = start.map((price, n) => amountsOf(n, price).total);
  const paid = special.map((price, n) => amountsOf(n, price).total);
  const without = (n: number, units: number) => full[n]! - amountsOf(n, start[n]!, items[n]!.quantity - units * QUANTITY_SCALE).total;
  const gainOf = (effect: Effect) => [...effect].reduce((sum, [n, off]) => sum + paid[n]! - full[n]! + off, 0);

  const running = book.promotions.filter((one) => promotionState(one, now) === "on");
  const single = items.map((line, n) => running.reduce<{ promotion: Promotion; off: Minor; gain: number } | null>((best, promotion) => {
    if (promotion.kind !== "off" || !isInPromotion(promotion, line)) return best;
    const off = promotion.valueKind === "percent" ? percentOf(full[n]!, promotion.value) : full[n]! - amountsOf(n, Math.max(0, start[n]! - promotion.value)).total;
    const gain = paid[n]! - full[n]! + off;
    return gain > (best?.gain ?? 0) ? { promotion, off, gain } : best;
  }, null));

  const free = new Set(items.keys());
  const groups = running.filter((one) => one.kind === "bundle" || one.kind === "gift");
  const chosen = new Map<number, { promotion: Promotion; off: Minor }>();
  for (;;) {
    let best: { promotion: Promotion; effect: Effect; gain: number } | null = null;
    for (const promotion of groups) {
      const effect = (promotion.kind === "bundle" ? bundle : gift)(promotion, items, start, free, without);
      const gain = gainOf(effect) - [...effect.keys()].reduce((sum, n) => sum + (single[n]?.gain ?? 0), 0);
      if (gain > (best?.gain ?? 0)) best = { promotion, effect, gain };
    }
    if (!best) break;
    for (const [n, off] of best.effect) {
      chosen.set(n, { promotion: best.promotion, off });
      free.delete(n);
    }
  }
  for (const n of free) if (single[n]) chosen.set(n, single[n]);

  const lines = items.map((line, n): PricedLine => {
    const found = chosen.get(n);
    const price = found ? start[n]! : special[n]!;
    return {
      ...amountsOf(n, price), price, taxRate: line.taxRate, regularPrice: price === line.price ? null : line.price,
      promotion: found?.off ? { id: found.promotion.id, name: found.promotion.name, amount: found.off } : null,
    };
  });
  const promotedLines = lines.reduce((sum, line) => sum + (line.promotion?.amount ?? 0), 0);
  const subtotal = lines.reduce((sum, line) => sum + line.total, 0) - promotedLines;
  const promotion = running.reduce<AppliedPromotion | null>((best, one) => {
    if (one.kind !== "total" || subtotal < one.minTotal) return best;
    const amount = one.valueKind === "percent" ? percentOf(subtotal, one.value) : Math.min(one.value, subtotal);
    return amount > (best?.amount ?? 0) ? { id: one.id, name: one.name, amount } : best;
  }, null);
  const promoted = promotedLines + (promotion?.amount ?? 0);
  // Only with lines that no other promotion took and that have no special price, which could be better.
  const open = new Set([...items.keys()].filter((n) => {
    const by = chosen.get(n);
    return special[n]! >= items[n]!.price && (!by || by.promotion.kind === "bundle" || by.promotion.kind === "gift");
  }));
  const hints = groups.flatMap((one) => hint(one, items, new Set([...open].filter((n) => (chosen.get(n)?.promotion ?? one) === one))) ?? []);
  return { lines, promotion, promoted, total: subtotal - (promotion?.amount ?? 0), hints };
}

/** Whether it can be charged, with the prices it really has. */
export const isPricedSaleValid = (items: readonly SaleItem[], { lines }: Pick<PricedSale, "lines">, taxIncluded: boolean): boolean =>
  isSaleValid(items.map((line, n) => ({ ...line, price: lines[n]!.price })), taxIncluded);

/** In each group the cheapest ones are free, from the dearest group down: the same as paying each group on its own. */
function bundle({ buy, get, ...promotion }: Promotion, items: readonly PricedItem[], prices: readonly Minor[], free: ReadonlySet<number>, without: (n: number, units: number) => Minor): Effect {
  const lines = [...free].filter((n) => unitsOf(items[n]!) > 0 && isInPromotion({ buy, get, ...promotion }, items[n]!)).sort((a, b) => prices[b]! - prices[a]! || a - b);
  const count = lines.reduce((sum, n) => sum + unitsOf(items[n]!), 0);
  const end = Math.floor(count / buy) * buy;
  const freeUpTo = (position: number) => Math.floor(position / buy) * (buy - get) + Math.max(0, (position % buy) - get);
  const effect: Effect = new Map();
  let at = 0;
  for (const n of lines) {
    if (at >= end) break;
    const last = Math.min(end, at + unitsOf(items[n]!));
    effect.set(n, without(n, freeUpTo(last) - freeUpTo(at)));
    at = last;
  }
  return effect;
}

function gift(promotion: Promotion, items: readonly PricedItem[], _prices: readonly Minor[], free: ReadonlySet<number>, without: (n: number, units: number) => Minor): Effect {
  const { buy, get, reward, value } = promotion;
  const target = [...free].find((n) => reward && isSame(reward, items[n]!));
  if (target === undefined) return new Map();
  const there = unitsOf(items[target]!);
  const both = isInPromotion(promotion, items[target]!);
  const others = [...free].filter((n) => n !== target && unitsOf(items[n]!) > 0 && isInPromotion(promotion, items[n]!));
  const bought = others.reduce((sum, n) => sum + unitsOf(items[n]!), 0);
  let given = Math.min(there, Math.floor((bought + (both ? there : 0)) / buy) * get);
  // The same unit cannot be bought and given.
  while (given > 0 && Math.ceil(given / get) * buy > bought + (both ? there - given : 0)) given--;
  if (!given) return new Map();
  const effect: Effect = new Map([[target, percentOf(without(target, given), value)]]);
  let needed = Math.ceil(given / get) * buy;
  for (const n of others) {
    if (needed <= 0) break;
    effect.set(n, 0);
    needed -= unitsOf(items[n]!);
  }
  return effect;
}

/** Says when a little more would complete a promotion. */
function hint(promotion: Promotion, items: readonly PricedItem[], open: ReadonlySet<number>): PromotionHint | null {
  const { id, name, buy, get, reward, rewardName } = promotion;
  const inside = [...open].filter((n) => isInPromotion(promotion, items[n]!)).reduce((sum, n) => sum + unitsOf(items[n]!), 0);
  if (promotion.kind === "bundle") {
    const extra = inside % buy;
    return extra >= get ? { id, name, missing: buy - extra, what: null } : null;
  }
  const target = [...open].find((n) => reward && isSame(reward, items[n]!));
  const there = target === undefined ? 0 : unitsOf(items[target]!);
  const both = target !== undefined && isInPromotion(promotion, items[target]!);
  if (!both) {
    const missing = Math.floor(inside / buy) * get - there;
    return missing > 0 ? { id, name, missing, what: rewardName } : null;
  }
  const rest = inside % (buy + get);
  return rest >= buy && rest < buy + get ? { id, name, missing: buy + get - rest, what: rewardName } : null;
}

/** Shares what is taken off the whole sale among its lines, to the last cent. `off` is the discount given by hand. */
export function chargedLines({ lines, promotion }: Pick<PricedSale, "lines" | "promotion">, off: Minor): DiscountedAmounts[] {
  const left = lines.map((line) => line.total - (line.promotion?.amount ?? 0));
  const whole = left.reduce((sum, total) => sum + total, 0);
  const shared = off + (promotion?.amount ?? 0);
  const upTo = (total: Minor) => (whole ? Number(divideRounded(BigInt(shared) * BigInt(total), BigInt(whole))) : 0);
  let before = 0;
  return lines.map((line, n) => {
    const total = left[n]! - (upTo(before + left[n]!) - upTo(before));
    before += left[n]!;
    const discount = line.total - total;
    return { total, discount, tax: discount || shared ? taxOf(total, line.taxRate, true) : line.tax };
  });
}

const nameIssue = (name: string): Issue | undefined => (!cleanText(name) ? "name_required" : cleanText(name).length > 60 ? "promo_name_too_long" : undefined);
const isMoney = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= MAX_MINOR;
const isUnits = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= 999;
export const isPercent = (value: number, max = 100): boolean => Number.isSafeInteger(value) && value > 0 && value <= max * TAX_SCALE;

export function checkPromotion(input: PromotionInput): Partial<Record<keyof PromotionInput, Issue>> {
  const { kind, valueKind, value, buy, get, scope, items, reward, fromDay, toDay } = input;
  const byPercent = kind === "gift" || valueKind === "percent";
  const issues: Partial<Record<keyof PromotionInput, Issue | undefined>> = {
    name: nameIssue(input.name),
    value: kind === "bundle" || (byPercent ? isPercent(value) : isMoney(value)) ? undefined : byPercent ? "promo_percent" : "amount_required",
    ...((kind === "bundle" || kind === "gift") && { buy: isUnits(buy) ? undefined : "promo_units" as const, get: isUnits(get) && (kind === "gift" || get < buy) ? undefined : "promo_units" as const }),
    ...(kind !== "total" && scope === "category" && { categoryId: input.categoryId ? undefined : "promo_category" as const }),
    ...(kind !== "total" && scope === "products" && { items: items.length ? undefined : "promo_items" as const }),
    ...(kind === "gift" && { reward: reward ? undefined : "promo_reward" as const }),
    ...(kind === "total" && { minTotal: isMoney(input.minTotal) ? undefined : "amount_required" as const }),
    fromDay: fromDay === null || isDay(fromDay) ? undefined : "promo_days",
    toDay: toDay === null || (isDay(toDay) && (fromDay === null || toDay >= fromDay)) ? undefined : "promo_days",
    days: input.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) ? undefined : "promo_days",
  };
  return Object.fromEntries(Object.entries(issues).filter(([, issue]) => issue));
}

export function checkPriceList({ name, percent }: PriceListInput): Partial<Record<keyof PriceListInput, Issue>> {
  const named = nameIssue(name);
  return { ...(named && { name: named }), ...(percent !== 0 && !isPercent(percent) && { percent: "promo_percent" as const }) };
}

export const isQuantityPriceValid = ({ minQuantity, price }: QuantityPrice): boolean =>
  Number.isSafeInteger(minQuantity) && minQuantity > 0 && minQuantity <= MAX_QUANTITY && Number.isSafeInteger(price) && price >= 0 && price <= MAX_MINOR;
