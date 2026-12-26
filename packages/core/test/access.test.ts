import { describe, expect, it } from "vitest";
import {
  checkUser, cleanCode, discountAmount, discountedLines, isDiscountValid, isPin, isReturnValid, MAX_WAIT, newRecoveryCode, refundCash, refundNoteIssue,
  returnedAmounts, saleAmounts, TAX_SCALE, waitAfter, type CashTerms, type SaleItem, type SoldLine,
} from "../src/index.ts";

/** The same numbers in every run. */
function random(seed: number) {
  return (max: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed % max; };
}

describe("people", () => {
  it("need a name and a PIN of 4 to 6 numbers", () => {
    const ana = { name: "Ana", role: "cashier" as const, permissions: [], pin: "1234" };
    expect(checkUser(ana, true)).toEqual({});
    expect(checkUser({ ...ana, pin: null }, false)).toEqual({});
    expect(checkUser({ ...ana, name: " ", pin: null }, true)).toEqual({ name: "name_required", pin: "pin_invalid" });
    expect(["123", "1234567", "12a4", "", " 1234"].filter(isPin)).toEqual([]);
    expect(() => checkUser({ ...ana, permissions: ["users" as "costs"] }, true)).toThrow(RangeError);
  });
  it("wait longer after each wrong PIN", () => {
    expect([1, 4, 5, 6, 7].map(waitAfter)).toEqual([0, 0, 30_000, 60_000, 120_000]);
    expect(waitAfter(1000)).toBe(MAX_WAIT);
  });
  it("get a recovery code that is easy to copy", () => {
    const codes = Array.from({ length: 200 }, newRecoveryCode);
    expect(new Set(codes).size).toBe(200);
    expect(codes.every((code) => /^([A-Z3-9]{4}-){2}[A-Z3-9]{4}$/.test(code) && !/[01258BIOSZL]/.test(code))).toBe(true);
    expect(cleanCode(" ak3p-9wxy ")).toBe("AK3P9WXY");
  });
});

describe("discounts", () => {
  it("only count for the total they were given for", () => {
    const half = { kind: "percent" as const, value: 50 * TAX_SCALE, gross: 1001 };
    expect(discountAmount(half, 1001)).toBe(501);
    expect(discountAmount(half, 1002)).toBe(0);
    expect(discountAmount(null, 1002)).toBe(0);
    expect(discountAmount({ kind: "amount", value: 1001, gross: 1001 }, 1001)).toBe(1001);
    expect(isDiscountValid({ kind: "amount", value: 1002 }, 1001)).toBe(false);
    expect(isDiscountValid({ kind: "percent", value: 100 * TAX_SCALE + 1 }, 1001)).toBe(false);
    expect(isDiscountValid({ kind: "amount", value: 0 }, 1001)).toBe(false);
  });
  it("are shared among the lines to the last cent", () => {
    const next = random(7);
    for (let n = 0; n < 500; n++) {
      const items: SaleItem[] = Array.from({ length: 1 + next(6) }, () => ({ price: next(5000), quantity: 1 + next(9000), taxRate: next(3) * 7500 }));
      const included = next(2) === 1;
      const gross = saleAmounts(items, included).total;
      const off = gross ? next(gross + 1) : 0;
      const lines = discountedLines(items, included, off);
      expect(lines.reduce((sum, line) => sum + line.discount, 0)).toBe(off);
      expect(lines.reduce((sum, line) => sum + line.total, 0)).toBe(gross - off);
      expect(lines.every((line) => line.total >= 0 && line.discount >= 0 && line.tax >= 0 && line.tax <= line.total)).toBe(true);
    }
  });
});

describe("returns", () => {
  const terms: CashTerms = { baseCurrency: "NIO", secondCurrency: "USD", exchangeRate: 36_600_000, cashRounding: 50 };
  it("give back, little by little, exactly what was paid", () => {
    const next = random(3);
    for (let n = 0; n < 500; n++) {
      const line: SoldLine = { total: next(100_000), tax: 0, quantity: 1 + next(9000), returned: 0 };
      line.tax = next(line.total + 1);
      const sum = { total: 0, tax: 0, NIO: 0, USD: 0 };
      while (line.returned < line.quantity) {
        const quantity = Math.min(line.quantity - line.returned, 1 + next(4000));
        expect(isReturnValid({ line, quantity })).toBe(true);
        const back = returnedAmounts({ line, quantity });
        for (const currency of ["NIO", "USD"] as const) sum[currency] += refundCash(sum.total, back.total, terms, currency)!;
        sum.total += back.total;
        sum.tax += back.tax;
        line.returned += quantity;
      }
      expect(sum).toMatchObject({ total: line.total, tax: line.tax, NIO: refundCash(0, line.total, terms, "NIO"), USD: refundCash(0, line.total, terms, "USD") });
      expect(isReturnValid({ line, quantity: 1 })).toBe(false);
    }
  });
  it("use the same rounding as the charge", () => {
    expect(refundCash(0, 2725, terms, "NIO")).toBe(2750);
    // Four returns of 0.25 are one coin of 0.50 for the first, and never more than 1.00 in all.
    expect([0, 25, 50, 75].map((before) => refundCash(before, 25, terms, "NIO"))).toEqual([50, 0, 50, 0]);
    expect(refundCash(0, 3660, terms, "EUR")).toBeNull();
  });
  it("need a reason", () => {
    expect(refundNoteIssue("mistake", "")).toBeUndefined();
    expect(refundNoteIssue("other", " ")).toBe("note_required");
    expect(refundNoteIssue("mistake", "x".repeat(201))).toBe("text_too_long");
  });
});
