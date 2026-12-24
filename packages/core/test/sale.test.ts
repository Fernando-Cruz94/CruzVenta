import { describe, expect, it } from "vitest";
import {
  cashDue, checkFreeItem, CURRENCIES, dueInSecond, isSaleValid, lineAmounts, MAX_MINOR, QUANTITY_SCALE, roundingSteps,
  saleAmounts, secondToBase, settleCash, type CashTerms,
} from "../src/index.ts";

const terms: CashTerms = { baseCurrency: "NIO", secondCurrency: "USD", exchangeRate: 36_600_000, cashRounding: 0 };
const units = (n: number) => n * QUANTITY_SCALE;
const pay = (total: number, currency: string, received: number, changeCurrency = "NIO", extra: Partial<CashTerms> = {}) =>
  settleCash(total, { ...terms, ...extra }, { currency, received, changeCurrency });

describe("sale totals", () => {
  it("adds lines, with tax inside or on top", () => {
    const items = [{ price: 2500, quantity: units(2), taxRate: 15_000 }, { price: 1700, quantity: units(1), taxRate: 0 }];
    expect(saleAmounts(items, true)).toEqual({ total: 6700, tax: 652 });
    expect(saleAmounts(items, false)).toEqual({ total: 7450, tax: 750 });
    expect(lineAmounts({ price: 2500, quantity: 500, taxRate: 0 }, true).total).toBe(1250);
  });
  it("rejects empty, broken or huge sales", () => {
    expect(isSaleValid([], true)).toBe(false);
    expect(isSaleValid([{ price: 1, quantity: 0, taxRate: 0 }], true)).toBe(false);
    expect(isSaleValid([{ price: 1, quantity: 1.5, taxRate: 0 }], true)).toBe(false);
    expect(isSaleValid([{ price: MAX_MINOR, quantity: units(2), taxRate: 0 }], true)).toBe(false);
    expect(isSaleValid([{ price: MAX_MINOR, quantity: units(1), taxRate: 0 }], true)).toBe(true);
  });
  it("needs an amount for an item outside the catalog", () => {
    expect(checkFreeItem({ name: "", price: 500 })).toEqual({});
    expect(checkFreeItem({ name: "x".repeat(81), price: 0 })).toEqual({ name: "name_too_long", price: "price_required" });
  });
});

describe("cash", () => {
  it("pays and gives change in the main currency", () => {
    expect(pay(20600, "NIO", 50000)).toEqual({ due: 20600, missing: 0, change: 29400, receivedBase: 50000, changeBase: 29400, rounding: 0 });
    expect(pay(20600, "NIO", 20000)).toMatchObject({ missing: 600, change: 0 });
  });
  it("pays in the second currency, with change in either", () => {
    expect(pay(20600, "USD", 2000)).toMatchObject({ receivedBase: 73200, change: 52600, rounding: 0 });
    expect(pay(20600, "USD", 2000, "USD")).toMatchObject({ change: 1437, changeBase: 52594, rounding: 6 });
    expect(pay(20600, "NIO", 50000, "USD")).toMatchObject({ change: 803, changeBase: 29390, rounding: 10 });
    expect(pay(20600, "USD", 562)).toMatchObject({ missing: 1 });
  });
  it("an exact payment is enough and gives no change in the same currency", () => {
    for (const total of [1, 2200, 7325, 36600, 99_999])
      for (const exchangeRate of [36_600_000, 36_624_300, 27_300, 250, 1_000_000]) {
        const exact = dueInSecond(total, { ...terms, exchangeRate })!;
        expect(pay(total, "USD", exact, "USD", { exchangeRate })).toMatchObject({ missing: 0, change: 0 });
      }
    expect(dueInSecond(400, { baseCurrency: "USD", secondCurrency: "COP", exchangeRate: 250, cashRounding: 0 })).toBe(1_600_000);
  });
  it("rounds the total and the change, never down to nothing", () => {
    expect(cashDue(2233, 0)).toBe(2233);
    expect(cashDue(2233, 50)).toBe(2250);
    expect(cashDue(20, 100)).toBe(100);
    expect(cashDue(0, 100)).toBe(0);
    expect(pay(2233, "NIO", 5000, "NIO", { cashRounding: 50 })).toMatchObject({ due: 2250, change: 2750, rounding: 17 });
    expect(pay(2200, "USD", 61, "NIO", { cashRounding: 100 })).toMatchObject({ change: 0, rounding: 33 });
  });
  it("refuses what it cannot count", () => {
    expect(pay(100, "EUR", 100)).toBeNull();
    expect(pay(100, "NIO", 1.5)).toBeNull();
    expect(pay(100, "NIO", -1)).toBeNull();
    expect(pay(100, "USD", MAX_MINOR)).toBeNull();
    expect(settleCash(100, { ...terms, secondCurrency: null, exchangeRate: null }, { currency: "USD", received: 100, changeCurrency: "NIO" })).toBeNull();
    expect(dueInSecond(MAX_MINOR, { ...terms, exchangeRate: 1 })).toBeNull();
  });
  it("always balances, whatever is sold and however it is paid", () => {
    let seed = 7;
    const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
    for (let n = 0; n < 20_000; n++) {
      const total = 1 + random(500_000);
      const cashRounding = [0, 5, 25, 50, 100][random(5)]!;
      const exchangeRate = 1_000_000 + random(60_000_000);
      const mine = { ...terms, cashRounding, exchangeRate };
      const currency = random(2) ? "NIO" : "USD";
      const changeCurrency = random(2) ? "NIO" : "USD";
      const received = random(700_000);
      const result = settleCash(total, mine, { currency, received, changeCurrency })!;
      if (result.missing) {
        const enough = settleCash(total, mine, { currency, received: received + result.missing, changeCurrency })!;
        expect(enough.missing).toBe(0);
        continue;
      }
      expect(result.change).toBeGreaterThanOrEqual(0);
      expect(result.receivedBase - result.changeBase).toBe(total + result.rounding);
      // Off by no more than the rounding steps plus one cent of the second currency.
      const cent = secondToBase(1, exchangeRate, 2, 2) + 1;
      expect(Math.abs(result.rounding)).toBeLessThanOrEqual(cashRounding * 1.5 + cent);
    }
  });
  it("offers bills and rounding steps for every currency", () => {
    for (const { code, bills } of CURRENCIES) {
      expect(bills.length).toBeGreaterThan(2);
      expect(roundingSteps(code).every((step) => Number.isSafeInteger(step) && step > 0)).toBe(true);
    }
  });
});
