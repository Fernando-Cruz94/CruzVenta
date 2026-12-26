import { describe, expect, it } from "vitest";
import {
  amountToFinish, checkSupplier, dayInMonth, daysBetween, eachOf, isDay, lineStock, lineTotal, monthsToWrite, payCurrencies, priceToKeep, settledBy, unitCost, type CashTerms,
} from "../src/index.ts";

const terms: CashTerms = { baseCurrency: "NIO", secondCurrency: "USD", exchangeRate: 36_600_000, cashRounding: 0 };

describe("what things cost", () => {
  it("divides what was paid between all the units, in the main currency", () => {
    expect(unitCost(24_000, 24_000, "NIO", terms)).toBe(1000);
    expect(unitCost(10_000, 24_000, "NIO", terms)).toBe(417);
    expect(unitCost(1000, 10_000, "USD", terms)).toBe(3660);
    expect(unitCost(1, 1_000_000, "NIO", terms)).toBe(1);
    expect(unitCost(0, 1000, "NIO", terms)).toBeNull();
    expect(unitCost(1000, 1000, "EUR", terms)).toBeNull();
    expect(unitCost(99_999_999_999, 1, "NIO", terms)).toBeNull();
    expect(unitCost(100, 1000, "PYG", { ...terms, baseCurrency: "USD", secondCurrency: "PYG", exchangeRate: 137 })).toBe(1);
  });
  it("goes from each to all and back", () => {
    expect(lineTotal(24_050, 3000)).toBe(72_150);
    expect(eachOf(72_150, 3000)).toBe(24_050);
    expect(lineTotal(99_999_999_999, 2000)).toBeNull();
    expect(eachOf(100, 0)).toBeNull();
    expect([lineStock(2000, 24_000), lineStock(1500, 500), lineStock(0, 1000), lineStock(1, 1), lineStock(9_999_999_000, 2000)]).toEqual([48_000, 750, null, null, null]);
  });
  it("suggests the price that keeps the profit, rounded up", () => {
    expect(priceToKeep(1800, 1200, 1300, "NIO", 0)).toBe(1950);
    expect(priceToKeep(1800, 1200, 1210, "NIO", 0)).toBe(1820);
    expect(priceToKeep(1800, 1200, 1210, "NIO", 100)).toBe(1900);
    expect(priceToKeep(1800, 1200, 1200, "NIO", 0)).toBeNull();
    expect(priceToKeep(1800, 0, 1200, "NIO", 0)).toBeNull();
    expect(priceToKeep(99_999_999_999, 1, 1000, "NIO", 0)).toBeNull();
  });
});

describe("paying a bill", () => {
  it("covers it in the same currency, whole or in parts", () => {
    expect(settledBy(5000, "NIO", { currency: "NIO", amount: 2000 }, terms)).toBe(2000);
    expect(settledBy(5000, "NIO", { currency: "NIO", amount: 5000 }, terms)).toBe(5000);
    for (const amount of [5001, 0, -1, 1.5]) expect(settledBy(5000, "NIO", { currency: "NIO", amount }, terms)).toBeNull();
    expect(settledBy(0, "NIO", { currency: "NIO", amount: 1 }, terms)).toBeNull();
  });
  it("covers it exactly in the other currency", () => {
    expect(amountToFinish(10_000, "USD", "NIO", terms)).toBe(366_000);
    expect(settledBy(10_000, "USD", { currency: "NIO", amount: 366_000 }, terms)).toBe(10_000);
    expect(settledBy(10_000, "USD", { currency: "NIO", amount: 366_001 }, terms)).toBeNull();
    expect(settledBy(10_000, "USD", { currency: "NIO", amount: 183_000 }, terms)).toBe(5000);
    expect(settledBy(10_000, "USD", { currency: "NIO", amount: 1 }, terms)).toBeNull();
    // Whatever is left can always be finished.
    for (let left = 1; left < 3000; left += 7) for (const [bill, other] of [["USD", "NIO"], ["NIO", "USD"]] as const) {
      expect(settledBy(left, bill, { currency: other, amount: amountToFinish(left, bill, other, terms)! }, terms)).toBe(left);
    }
  });
  it("only offers currencies whose rate is known", () => {
    expect(payCurrencies("USD", terms)).toEqual(["USD", "NIO"]);
    expect(payCurrencies("EUR", terms)).toEqual(["EUR"]);
    expect(settledBy(100, "EUR", { currency: "NIO", amount: 100 }, terms)).toBeNull();
    expect(settledBy(100, "EUR", { currency: "EUR", amount: 100 }, terms)).toBe(100);
  });
});

describe("days and months", () => {
  it("knows real days", () => {
    expect(["2026-02-28", "2024-02-29", "2026-02-29", "2026-13-01", "2026-1-1", ""].map(isDay)).toEqual([true, true, false, false, false, false]);
    expect([daysBetween("2026-12-26", "2027-01-02"), daysBetween("2026-12-26", "2026-12-25")]).toEqual([7, -1]);
    expect([dayInMonth("2026-02", 31), dayInMonth("2026-12", 31), dayInMonth("2026-04", 5)]).toEqual(["2026-02-28", "2026-12-31", "2026-04-05"]);
  });
  it("reminds of this month and the one before, never earlier than it started", () => {
    const rent = { day: 31, since: "2026-11" };
    expect(monthsToWrite(rent, [], "2027-01-30")).toEqual(["2026-12"]);
    expect(monthsToWrite(rent, [], "2027-01-31")).toEqual(["2026-12", "2027-01"]);
    expect(monthsToWrite(rent, ["2026-12"], "2027-02-28")).toEqual(["2027-01", "2027-02"]);
    expect(monthsToWrite(rent, ["2026-11"], "2026-11-30")).toEqual([]);
    expect(monthsToWrite({ day: 1, since: "2026-12" }, ["2026-12"], "2026-12-26")).toEqual([]);
  });
  it("checks suppliers", () => {
    expect(checkSupplier({ name: " ", phone: "", notes: "" })).toEqual({ name: "name_required" });
    expect(checkSupplier({ name: "a".repeat(81), phone: "1".repeat(41), notes: "n".repeat(201) })).toEqual({ name: "name_too_long", phone: "text_too_long", notes: "text_too_long" });
  });
});
