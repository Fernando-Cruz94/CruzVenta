import { describe, expect, it } from "vitest";
import { canBecome, checkOrder, isAdvanceValid, isPointsRuleValid, mostToReceive, orderLeft, pointsEarned, pointsKept, pointsOff, pointsReturn, type OrderInput } from "../src/index.ts";

const terms = { baseCurrency: "NIO", secondCurrency: "USD", exchangeRate: 36_600_000, cashRounding: 0 };
const cash = (amount: number, currency = "NIO") => ({ method: "cash" as const, currency, amount, reference: "" });

describe("orders", () => {
  it("asks for the customer only when something is kept aside", () => {
    const input: OrderInput = { kind: "quote", customerId: null, day: null, place: "", note: "" };
    expect(checkOrder(input)).toEqual({});
    expect(checkOrder({ ...input, kind: "layaway" })).toEqual({ customerId: "customer_required" });
    expect(checkOrder({ ...input, day: "2026-02-30", place: "x".repeat(201), note: "x".repeat(201) })).toEqual({ day: "day_invalid", place: "text_too_long", note: "text_too_long" });
    expect([canBecome("quote", "order"), canBecome("order", "layaway"), canBecome("quote", "quote"), canBecome("order", "quote")]).toEqual([true, true, true, false]);
  });
  it("says what is left, and forgives only what coins cannot count", () => {
    expect(orderLeft(1002, [], 5)).toBe(1002);
    expect(orderLeft(1002, [{ method: "cash", base: 1000 }], 5)).toBe(0);
    expect(orderLeft(1002, [{ method: "card", base: 1000 }], 5)).toBe(2);
    expect(orderLeft(1002, [{ method: "cash", base: 1000 }], 0)).toBe(2);
    expect(orderLeft(1003, [{ method: "cash", base: 1005 }], 5)).toBe(0);
  });
  it("never receives more than what is missing", () => {
    expect(isAdvanceValid(1000, terms, cash(1000))).toBe(true);
    for (const bad of [cash(1001), cash(0), cash(-5), cash(1.5), cash(100, "EUR"), { ...cash(100), method: "card" as const, reference: "4111 1111 1111 1111" }]) expect(isAdvanceValid(1000, terms, bad)).toBe(false);
    const most = mostToReceive(10_000, terms, "cash", "USD")!;
    expect([isAdvanceValid(10_000, terms, cash(most, "USD")), isAdvanceValid(10_000, terms, cash(most + 1, "USD"))]).toEqual([true, false]);
    expect(isAdvanceValid(0, terms, cash(1))).toBe(false);
  });
});

describe("points", () => {
  const rule = { per: 1000, value: 50 };
  it("are earned and used whole", () => {
    expect([pointsEarned(999, rule), pointsEarned(2999, rule), pointsEarned(5000, null)]).toEqual([0, 2, 0]);
    expect(pointsOff(10, 5000, rule)).toEqual({ points: 10, off: 500 });
    expect(pointsOff(200, 5049, rule)).toEqual({ points: 100, off: 5000 });
    expect([pointsOff(10, 5000, null), pointsOff(0, 5000, rule)]).toEqual([{ points: 0, off: 0 }, { points: 0, off: 0 }]);
  });
  it("never give more than what is bought", () => {
    expect([isPointsRuleValid(rule), isPointsRuleValid({ per: 100, value: 100 }), isPointsRuleValid({ per: 0, value: 0 }), isPointsRuleValid({ per: 10.5, value: 1 })]).toEqual([true, false, false, false]);
    expect(pointsReturn(rule)).toBe(500);
  });
  it("are kept in proportion to what was kept", () => {
    expect([pointsKept(10, 10_000, 10_000), pointsKept(10, 9999, 10_000), pointsKept(10, 5000, 10_000), pointsKept(10, 0, 10_000)]).toEqual([10, 9, 5, 0]);
  });
});
