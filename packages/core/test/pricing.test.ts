import { describe, expect, it } from "vitest";
import {
  chargedLines, checkPriceList, checkPromotion, NO_SPECIALS, priceBook, priceSale, promotionState, saleAmounts,
  type PricedItem, type Promotion, type PromotionInput,
} from "../src/index.ts";

// A Saturday
const now = new Date(2026, 11, 26, 12);
const item = (productId: string | null, price: number, units: number, extra: Partial<PricedItem> = {}): PricedItem =>
  ({ productId, presentationId: null, categoryId: "drinks", unit: "unit", price, quantity: units * 1000, taxRate: 0, ...extra });
const promo = (extra: Partial<Promotion>): Promotion => ({
  id: extra.name ?? "p", name: "p", kind: "off", valueKind: "percent", value: 10_000, buy: 0, get: 0, scope: "all", categoryId: null, items: [], reward: null, rewardName: null,
  minTotal: 0, fromDay: null, toDay: null, days: [], active: true, ...extra,
});
const one = (productId: string, presentationId: string | null = null) => ({ productId, presentationId });
const book = (promotions: Promotion[], more: Partial<Parameters<typeof priceBook>[0]> = {}) => priceBook({ lists: [], listPrices: [], quantityPrices: [], promotions, ...more });
const price = (items: PricedItem[], promotions: Promotion[], more = {}, list: string | null = null) => priceSale(items, true, book(promotions, more), list, now);
const twoForOne = promo({ name: "2x1", kind: "bundle", buy: 2, get: 1 });

describe("lists and quantities", () => {
  const lists = [{ id: "w", name: "Mayoreo", percent: 10_000 }];
  it("uses the price of the list, its percentage, or the usual one", () => {
    const more = { lists, listPrices: [{ listId: "w", ...one("a"), price: 700 }, { listId: "w", ...one("a", "box"), price: 5000 }] };
    const items = [item("a", 1000, 1), item("a", 9000, 1, { presentationId: "box" }), item("b", 999, 2), item(null, 500, 1)];
    expect(price(items, [], more, "w").lines.map((l) => [l.price, l.regularPrice])).toEqual([[700, 1000], [5000, 9000], [899, 999], [500, null]]);
    expect(price(items, [], more).total).toBe(1000 + 9000 + 1998 + 500);
    expect(price(items, [], more, "gone").total).toBe(12_498);
  });
  it("gives the price of the biggest quantity reached, if it is lower", () => {
    const more = { lists, quantityPrices: [{ productId: "a", minQuantity: 6000, price: 950 }, { productId: "a", minQuantity: 12_000, price: 800 }] };
    expect([5, 6, 11, 12, 100].map((units) => price([item("a", 1000, units)], [], more).lines[0]!.price)).toEqual([1000, 950, 950, 800, 800]);
    expect([6, 12].map((units) => price([item("a", 1000, units)], [], more, "w").lines[0]!.price)).toEqual([900, 800]);
    expect(price([item("a", 1000, 50, { presentationId: "box" })], [], more).lines[0]!.price).toBe(1000);
  });
});

describe("promotions", () => {
  it("takes off a percentage or an amount, never more than the price", () => {
    expect(price([item("a", 1005, 3)], [promo({})])).toMatchObject({ total: 2713, promoted: 302 });
    expect(price([item("a", 1005, 3)], [promo({ valueKind: "amount", value: 200 })])).toMatchObject({ total: 2415 });
    expect(price([item("a", 100, 3)], [promo({ valueKind: "amount", value: 200 })])).toMatchObject({ total: 0, promoted: 300 });
  });
  it("only counts where and when it should", () => {
    const at = (extra: Partial<Promotion>, line = item("a", 1000, 1)) => price([line], [promo(extra)]).promoted;
    expect(at({ scope: "category", categoryId: "drinks" })).toBe(100);
    expect(at({ scope: "category", categoryId: "food" })).toBe(0);
    expect(at({ scope: "products", items: [one("b"), one("a")] })).toBe(100);
    expect(at({ scope: "products", items: [one("a", "box")] })).toBe(0);
    expect(at({}, item(null, 1000, 1))).toBe(0);
    expect(at({ days: [6] })).toBe(100);
    expect(at({ days: [0, 5] })).toBe(0);
    expect(at({ fromDay: "2026-12-26", toDay: "2026-12-26" })).toBe(100);
    expect(at({ fromDay: "2026-12-27" })).toBe(0);
    expect(at({ toDay: "2026-12-25" })).toBe(0);
    expect(at({ active: false })).toBe(0);
    // A box is not one more unit
    expect(at({ valueKind: "amount", value: 100 }, item("a", 1000, 1, { presentationId: "box" }))).toBe(0);
    expect(at({}, item("a", 1000, 1, { presentationId: "box" }))).toBe(100);
    expect(promotionState(promo({ toDay: "2026-12-26" }), new Date(2026, 11, 26, 23, 59, 59))).toBe("on");
    expect(promotionState(promo({ toDay: "2026-12-26" }), new Date(2026, 11, 27))).toBe("ended");
  });
  it("frees the cheapest of each group", () => {
    const total = (units: number, p = twoForOne) => price([item("a", 1000, units)], [p]).total;
    expect([1, 2, 3, 4, 5].map((units) => total(units))).toEqual([1000, 1000, 2000, 2000, 3000]);
    expect([2, 3, 5, 6].map((units) => total(units, promo({ kind: "bundle", buy: 3, get: 2 })))).toEqual([2000, 2000, 4000, 4000]);
    expect(price([item("a", 1000, 1), item("b", 5000, 2), item("c", 1000, 1)], [twoForOne]).total).toBe(6000);
    // What is weighed and boxes are not counted, unless the box was chosen
    expect(price([item("a", 1000, 4, { unit: "lb" })], [twoForOne]).promoted).toBe(0);
    expect(price([item("a", 1000, 4, { presentationId: "box" })], [twoForOne]).promoted).toBe(0);
    expect(price([item("a", 1000, 4, { presentationId: "box" })], [{ ...twoForOne, scope: "products", items: [one("a", "box")] }]).promoted).toBe(2000);
  });
  it("gives something for buying something else", () => {
    const gift = promo({ name: "g", kind: "gift", buy: 2, get: 1, value: 100_000, scope: "products", items: [one("a")], reward: one("b"), rewardName: "Pan" });
    expect(price([item("a", 1000, 2), item("b", 300, 1)], [gift])).toMatchObject({ total: 2000, hints: [] });
    expect(price([item("a", 1000, 5), item("b", 300, 3)], [gift]).total).toBe(5300);
    expect(price([item("a", 1000, 1), item("b", 300, 3)], [gift]).total).toBe(1900);
    expect(price([item("a", 1000, 2)], [gift]).hints).toEqual([{ id: "g", name: "g", missing: 1, what: "Pan" }]);
    // The third at half price, of the same product
    const third = { ...gift, value: 50_000, reward: one("a") };
    expect([2, 3, 5, 6].map((units) => price([item("a", 1000, units)], [third]).total)).toEqual([2000, 2500, 4500, 5000]);
    expect(price([item("a", 1000, 2)], [third]).hints).toMatchObject([{ missing: 1 }]);
  });
  it("never adds up over a line, and picks what is best for the customer", () => {
    const more = { quantityPrices: [{ productId: "a", minQuantity: 10_000, price: 400 }] };
    expect(price([item("a", 1000, 2)], [promo({}), promo({ name: "b", value: 20_000 })])).toMatchObject({ total: 1600, lines: [{ promotion: { name: "b" } }] });
    expect(price([item("a", 1000, 2)], [promo({}), twoForOne])).toMatchObject({ total: 1000, lines: [{ promotion: { name: "2x1" } }] });
    expect(price([item("a", 1000, 10)], [twoForOne], more)).toMatchObject({ total: 4000, lines: [{ price: 400, regularPrice: 1000, promotion: null }] });
    expect(price([item("a", 1000, 10)], [promo({ value: 70_000 })], more)).toMatchObject({ total: 3000, lines: [{ price: 1000, regularPrice: null }] });
    // Each one on its own is better than the group
    expect(price([item("a", 1000, 1), item("b", 100, 1)], [twoForOne, promo({ value: 50_000 })]).total).toBe(550);
  });
  it("takes off the whole sale last, only from its minimum", () => {
    const whole = promo({ name: "t", kind: "total", value: 10_000, minTotal: 2000 });
    expect(price([item("a", 1000, 2), item(null, 500, 1)], [whole])).toMatchObject({ total: 2250, promotion: { name: "t", amount: 250 } });
    expect(price([item("a", 1000, 2)], [whole, twoForOne])).toMatchObject({ total: 1000, promotion: null });
    expect(price([item("a", 100, 1)], [promo({ kind: "total", valueKind: "amount", value: 500, minTotal: 1 })]).total).toBe(0);
  });
  it("says when one more completes a group", () => {
    expect(price([item("a", 1000, 1)], [twoForOne]).hints).toEqual([{ id: "2x1", name: "2x1", missing: 1, what: null }]);
    expect(price([item("a", 1000, 2)], [twoForOne]).hints).toEqual([]);
    expect(price([item("a", 1000, 3)], [twoForOne]).hints).toHaveLength(1);
    expect(price([], [twoForOne]).hints).toEqual([]);
  });
});

it("always adds up, and never charges more than without promotions", () => {
  let seed = 7;
  const random = (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * max); };
  const names = ["a", "b", "c", "d"];
  for (let round = 0; round < 4000; round++) {
    const included = random(2) === 0;
    const items = names.slice(0, 1 + random(4)).map((name) => item(random(8) ? name : null, random(3000), 1 + random(7), {
      quantity: random(5) ? (1 + random(7)) * 1000 : 1 + random(5000), categoryId: random(2) ? "drinks" : "food", taxRate: random(2) * 15_000, presentationId: random(5) ? null : "box", unit: random(5) ? "unit" : "lb",
    }));
    const promotions = Array.from({ length: random(5) }, (_, n) => {
      const kind = (["off", "bundle", "gift", "total"] as const)[random(4)]!;
      const get = 1 + random(2);
      return promo({
        name: `p${n}`, kind, get, buy: get + 1 + random(2), valueKind: kind !== "gift" && random(2) ? "amount" : "percent", value: 1 + random(100_000), minTotal: random(5000),
        scope: (["all", "category", "products"] as const)[random(3)]!, categoryId: "drinks", items: [one(names[random(4)]!), one(names[random(4)]!)], reward: one(names[random(4)]!),
      });
    });
    const more = {
      lists: [{ id: "w", name: "w", percent: random(50_000) }], listPrices: [{ listId: "w", ...one("a"), price: random(3000) }],
      quantityPrices: [{ productId: "b", minQuantity: 1 + random(5000), price: random(3000) }],
    };
    const list = random(2) ? "w" : null;
    const plain = priceSale(items, included, book([], more), list, now);
    const priced = priceSale(items, included, book(promotions, more), list, now);
    expect(priced.total).toBeLessThanOrEqual(plain.total);
    expect(priced.total).toBeGreaterThanOrEqual(0);
    expect(priced.promoted).toBe(priced.lines.reduce((sum, line) => sum + (line.promotion?.amount ?? 0), 0) + (priced.promotion?.amount ?? 0));
    expect(priced.lines.reduce((sum, line) => sum + line.total, 0) - priced.promoted).toBe(priced.total);
    const off = random(priced.total + 1);
    const charged = chargedLines(priced, off);
    expect(charged.reduce((sum, line) => sum + line.total, 0)).toBe(priced.total - off);
    expect(charged.reduce((sum, line) => sum + line.discount, 0)).toBe(priced.promoted + off);
    expect(charged.every((line, n) => line.total >= 0 && line.discount >= 0 && line.tax >= 0 && line.tax <= line.total && line.total + line.discount === priced.lines[n]!.total)).toBe(true);
    // Without anything special it is the sale of always
    expect(priceSale(items, included, NO_SPECIALS, null, now).total).toBe(saleAmounts(items, included).total);
  }
});

it("stays fast with big quantities and many promotions", () => {
  const items = Array.from({ length: 100 }, (_, n) => item(`p${n}`, 100 + n, 9999));
  const promotions = Array.from({ length: 50 }, (_, n) => promo({ name: `p${n}`, kind: n % 2 ? "bundle" : "gift", buy: 3, get: 2, value: 50_000, scope: "products", items: [one(`p${n}`), one(`p${n + 1}`)], reward: one(`p${n}`) }));
  const start = performance.now();
  price(items, promotions);
  expect(performance.now() - start).toBeLessThan(500);
});

it("checks what is written", () => {
  const { id: _, rewardName: __, ...input } = promo({});
  const check = (extra: Partial<PromotionInput>) => checkPromotion({ ...input, ...extra });
  expect(check({})).toEqual({});
  expect(check({ name: " ", value: 0 })).toEqual({ name: "name_required", value: "promo_percent" });
  expect(check({ value: 100_001 })).toEqual({ value: "promo_percent" });
  expect(check({ kind: "bundle", buy: 2, get: 2 })).toEqual({ get: "promo_units" });
  expect(check({ kind: "gift", buy: 1, get: 1 })).toEqual({ reward: "promo_reward" });
  expect(check({ kind: "total" })).toEqual({ minTotal: "amount_required" });
  expect(check({ scope: "products" })).toEqual({ items: "promo_items" });
  expect(check({ scope: "category" })).toEqual({ categoryId: "promo_category" });
  expect(check({ fromDay: "2026-12-31", toDay: "2026-12-01" })).toEqual({ toDay: "promo_days" });
  expect(check({ fromDay: "2026-02-31" })).toEqual({ fromDay: "promo_days" });
  expect(checkPriceList({ name: "Mayoreo", percent: 0 })).toEqual({});
  expect(checkPriceList({ name: "", percent: -1 })).toEqual({ name: "name_required", percent: "promo_percent" });
});
