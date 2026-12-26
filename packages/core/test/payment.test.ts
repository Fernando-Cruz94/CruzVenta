import { describe, expect, it } from "vitest";
import { inCash, leftToPay, MAX_MINOR, referenceIssue, secondToBase, settle, settleCash, type CashTerms, type Method, type Tender } from "../src/index.ts";

const terms: CashTerms = { baseCurrency: "NIO", secondCurrency: "USD", exchangeRate: 36_600_000, cashRounding: 0 };
const by = (method: Method, amount: number, currency = "NIO"): Tender => ({ method, currency, amount, reference: "" });
const pay = (total: number, tenders: Tender[], changeCurrency = "NIO", extra: Partial<CashTerms> = {}) => settle(total, { ...terms, ...extra }, { tenders, changeCurrency });

describe("paying in several ways", () => {
  it("takes a card or a transfer for the exact amount, without rounding", () => {
    expect(pay(2233, [by("card", 2233)], "NIO", { cashRounding: 50 })).toEqual({ missing: 0, change: 0, changeBase: 0, rounding: 0, bases: [2233] });
    expect(pay(20_600, [by("transfer", 563, "USD")])).toMatchObject({ missing: 0, change: 0, rounding: 6 });
    expect(pay(2233, [by("card", 2000)])).toMatchObject({ missing: 233 });
    expect(pay(2233, [by("card", 2234)])).toBeNull();
    expect(pay(20_600, [by("transfer", 564, "USD")])).toBeNull();
  });
  it("mixes dollars, cordobas and a card, with change from the cash", () => {
    expect(pay(50_000, [by("cash", 500, "USD"), by("cash", 20_000), by("card", 11_700)])).toMatchObject({ missing: 0, change: 0, rounding: 0 });
    expect(pay(50_000, [by("card", 30_000), by("cash", 50_000)])).toMatchObject({ change: 30_000, rounding: 0 });
    expect(pay(50_000, [by("cash", 1000, "USD"), by("cash", 20_000)])).toMatchObject({ change: 6600 });
    expect(pay(50_000, [by("cash", 1000, "USD"), by("cash", 20_000)], "USD")).toMatchObject({ change: 180, changeBase: 6588, rounding: 12 });
    expect(pay(50_000, [by("card", 30_000), by("transfer", 20_000)])).toMatchObject({ missing: 0, rounding: 0 });
  });
  it("refuses what is not needed or not valid", () => {
    expect(pay(500, [by("card", 500), by("cash", 100)])).toBeNull();
    expect(pay(500, [by("card", 500), by("card", 100)])).toBeNull();
    expect(pay(500, [by("card", 0)])).toBeNull();
    expect(pay(500, [by("cash", 0), by("cash", 500)])).toBeNull();
    expect(pay(500, [])).toBeNull();
    expect(pay(500, [by("card", 500, "EUR")])).toBeNull();
    expect(pay(500, [by("check" as Method, 500)])).toBeNull();
    expect(pay(500, [by("cash", MAX_MINOR, "USD")])).toBeNull();
    expect(pay(0, [by("cash", 0)])).toMatchObject({ missing: 0, change: 0 });
  });
  it("does not accept the number of a card as a reference", () => {
    expect(referenceIssue("card", "4242 4242 4242 4242")).toBe("card_number");
    expect(referenceIssue("card", "004512")).toBeUndefined();
    expect(referenceIssue("transfer", "4242424242424242")).toBeUndefined();
    expect(referenceIssue("transfer", "x".repeat(61))).toBe("text_too_long");
    expect(pay(500, [{ ...by("card", 500), reference: "4242-4242-4242-4242" }])).toBeNull();
  });
  it("always balances, and the exact amount always finishes", () => {
    let seed = 11;
    const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
    let finished = 0;
    for (let n = 0; n < 20_000; n++) {
      const total = 1 + random(300_000);
      const mine = { ...terms, cashRounding: [0, 25, 100][random(3)]!, exchangeRate: 1_000_000 + random(60_000_000) };
      const changeCurrency = random(2) ? "NIO" : "USD";
      const tenders: Tender[] = [];
      for (let k = random(3); k >= 0; k--) {
        const method = (["cash", "card", "transfer"] as const)[random(3)]!;
        const currency = random(2) ? "NIO" : "USD";
        const left = leftToPay(total, mine, tenders, method, currency)!;
        if (left < 2) break;
        tenders.push(by(method, 1 + random(left - 1), currency));
      }
      const method = (["cash", "card", "transfer"] as const)[random(3)]!;
      const currency = random(2) ? "NIO" : "USD";
      const exact = leftToPay(total, mine, tenders, method, currency)!;
      if (exact > 0) tenders.push(by(method, exact, currency));
      const result = settle(total, mine, { tenders, changeCurrency });
      expect(result, JSON.stringify({ total, mine, tenders })).not.toBeNull();
      if (result!.missing) {
        // The cash already covers the total, but not its rounding: only a coin is missing, never a card.
        expect([exact, method === "cash", tenders.some((one) => one.method !== "cash")]).toEqual([0, false, false]);
        continue;
      }
      expect(result!.bases.reduce((a, b) => a + b, 0) - result!.changeBase).toBe(total + result!.rounding);
      const cent = secondToBase(1, mine.exchangeRate, 2, 2) + 1;
      expect(Math.abs(result!.rounding)).toBeLessThanOrEqual(mine.cashRounding * 1.5 + cent * 2);
      finished += 1;
    }
    expect(finished).toBeGreaterThan(19_500);
  });
  it("counts a cash sale exactly like before", () => {
    for (const [total, currency, received, changeCurrency] of [[20_600, "USD", 2000, "USD"], [2233, "NIO", 5000, "NIO"], [2200, "USD", 61, "NIO"]] as const) {
      const old = settleCash(total, { ...terms, cashRounding: 50 }, { currency, received, changeCurrency })!;
      expect(settle(total, { ...terms, cashRounding: 50 }, inCash({ currency, received, changeCurrency }))).toMatchObject({ missing: 0, change: old.change, changeBase: old.changeBase, rounding: old.rounding });
    }
  });
});
