import { describe, expect, it } from "vitest";
import { checkExchange, checkMovement, countTotal, CURRENCIES, daysWithoutCopy, denominations, isShiftForgotten, type MovementInput } from "../src/index.ts";

describe("counting the drawer", () => {
  it("lists bills and coins from the biggest, as whole amounts", () => {
    expect(denominations("NIO").slice(0, 3)).toEqual([100_000, 50_000, 20_000]);
    expect(denominations("NIO").at(-1)).toBe(10);
    for (const { code } of CURRENCIES) {
      const list = denominations(code);
      expect(list.every((value) => Number.isSafeInteger(value) && value > 0), code).toBe(true);
      expect(new Set(list).size, code).toBe(list.length);
    }
  });
  it("adds the pieces and the rest", () => {
    expect(countTotal({ pieces: [{ value: 10_000, quantity: 3 }, { value: 25, quantity: 7 }], other: 5 })).toBe(30_180);
    expect(countTotal({ pieces: [], other: 0 })).toBe(0);
  });
  it.each([[-1, 0], [1.5, 0], [100_000, 0], [1, -5], [1, Number.NaN], [99_999, 99_999_999_999]])("rejects %s pieces and %s more", (quantity, other) => {
    expect(countTotal({ pieces: [{ value: 100_000, quantity }], other })).toBeNull();
  });
});

describe("money in and out", () => {
  const input: MovementInput = { kind: "out", reason: "supplier", currency: "NIO", amount: 100, note: "" };
  it("needs an amount, a reason of its kind, and a note for other", () => {
    expect(checkMovement(input)).toEqual({});
    expect(checkMovement({ ...input, amount: 0 })).toEqual({ amount: "amount_required" });
    expect(checkMovement({ ...input, kind: "in" })).toHaveProperty("reason");
    expect(checkMovement({ ...input, reason: "other", note: "  " })).toEqual({ note: "note_required" });
    expect(checkMovement({ ...input, note: "x".repeat(201) })).toEqual({ note: "text_too_long" });
  });
  it("needs both sides of an exchange", () => {
    expect(checkExchange({ currency: "USD", amount: 100 }, { currency: "NIO", amount: 0 })).toEqual({ into: "amount_required" });
  });
});

describe("reminders", () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour);
  it("notices a shift of another day, not one that crossed midnight", () => {
    expect(isShiftForgotten(at(22, 8).toISOString(), at(23, 8))).toBe(true);
    expect(isShiftForgotten(at(22, 20).toISOString(), at(23, 2))).toBe(false);
    expect(isShiftForgotten(at(23, 0).toISOString(), at(23, 23))).toBe(false);
  });
  it("reminds after 3 days without any copy and 7 since the last one", () => {
    const day = (n: number) => at(n, 10).toISOString();
    expect(daysWithoutCopy(null, null, at(20, 10))).toBeNull();
    expect(daysWithoutCopy(null, day(18), at(20, 10))).toBeNull();
    expect(daysWithoutCopy(null, day(17), at(20, 10))).toBe(3);
    expect(daysWithoutCopy(day(14), day(1), at(20, 10))).toBeNull();
    expect(daysWithoutCopy(day(13), day(1), at(20, 10))).toBe(7);
  });
});
