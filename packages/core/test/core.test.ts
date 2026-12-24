import { describe, expect, it } from "vitest";
import {
  baseToSecond, checkBusiness, checkProduct, checkTax, CURRENCIES, divideRounded, formatMoney, formatScaled,
  MAX_MINOR, parseMoney, parseScaled, searchText, secondToBase, taxOf, unitProfit, type BusinessInput,
} from "../src/index.ts";

describe("reading typed amounts", () => {
  it.each([
    ["12.50", 1250], ["12.5", 1250], ["12", 1200], [".5", 50], ["12.", 1200], ["0", 0],
    ["1,234.56", 123456], ["1,234,567.80", 123456780], [" 7 ", 700], ["0.29", 29], ["1.15", 115],
  ])("reads %s", (text, value) => expect(parseMoney(text, 2, "comma-dot")).toBe(value));

  it.each(["", " ", ".", "1,50", "12,5", "1,2345", "1.234", "-5", "1e3", "abc", "1..2", "1 000", "٣", ",500", "1.2,3"])(
    "rejects %j instead of guessing", (text) => expect(parseMoney(text, 2, "comma-dot")).toBeNull());

  it("supports the comma as decimal separator", () => {
    expect(parseMoney("1.234,56", 2, "dot-comma")).toBe(123456);
    expect(parseMoney("12.50", 2, "dot-comma")).toBeNull();
  });
  it("supports currencies without decimals", () => {
    expect(parseMoney("1.500", 0, "dot-comma")).toBe(1500);
    expect(parseMoney("1500,5", 0, "dot-comma")).toBeNull();
  });
  it("has an upper limit", () => {
    expect(parseMoney("999999999.99", 2, "comma-dot")).toBe(MAX_MINOR);
    expect(parseMoney("1000000000", 2, "comma-dot")).toBeNull();
    expect(parseScaled("9".repeat(30), 2, "comma-dot")).toBeNull();
  });
});

describe("formatting", () => {
  it("writes groups and decimals", () => {
    expect(formatScaled(123456789, 2, "comma-dot")).toBe("1,234,567.89");
    expect(formatScaled(5, 2, "dot-comma")).toBe("0,05");
    expect(formatScaled(1500, 0, "dot-comma")).toBe("1.500");
    expect(formatScaled(36_600_000, 6, "comma-dot", { minDecimals: 2 })).toBe("36.60");
    expect(formatScaled(36_624_300, 6, "comma-dot", { minDecimals: 2 })).toBe("36.6243");
  });
  it("tells two currencies with the same symbol apart", () => {
    expect(formatMoney(1250, "NIO", "comma-dot", "USD")).toBe("C$ 12.50");
    expect(formatMoney(1250, "MXN", "comma-dot", "COP")).toBe("MXN 12.50");
    expect(formatMoney(-1250, "USD", "comma-dot")).toBe("-US$ 12.50");
  });
  it("reads back everything it writes", () => {
    for (const { decimals } of CURRENCIES)
      for (const format of ["comma-dot", "dot-comma"] as const)
        for (const grouping of [true, false])
          for (const n of [0, 1, 9, 10, 99, 100, 101, 999, 1000, 99999, 100000, 123456789, MAX_MINOR])
            expect(parseMoney(formatScaled(n, decimals, format, { grouping }), decimals, format)).toBe(n);
  });
});

describe("money math", () => {
  it("rounds half away from zero", () => {
    expect([5n, 4n, -5n, -4n].map((n) => divideRounded(n, 10n))).toEqual([1n, 0n, -1n, 0n]);
  });
  it("converts between currencies", () => {
    expect(secondToBase(1000, 36_600_000, 2, 2)).toBe(36600);
    expect(secondToBase(1, 36_624_300, 2, 2)).toBe(37);
    expect(baseToSecond(20600, 36_600_000, 2, 2)).toBe(563);
    expect(secondToBase(100, 950_500_000, 2, 0)).toBe(951);
    expect(baseToSecond(951, 950_500_000, 2, 0)).toBe(100);
    expect(() => baseToSecond(1, 0, 2, 2)).toThrow();
  });
  it("computes tax inside or on top of the price", () => {
    expect(taxOf(11500, 15000, true)).toBe(1500);
    expect(taxOf(10000, 15000, false)).toBe(1500);
    expect(taxOf(10000, 8875, false)).toBe(888);
    expect(taxOf(10000, 0, true)).toBe(0);
  });
  it("does not count tax as profit", () => {
    expect(unitProfit(11500, 8000, 15000, true)).toEqual({ amount: 2000, marginPermille: 200 });
    expect(unitProfit(10000, 8000, 15000, false)).toEqual({ amount: 2000, marginPermille: 200 });
    expect(unitProfit(2200, 1700, 0, true)).toEqual({ amount: 500, marginPermille: 227 });
    expect(unitProfit(1000, 1500, 0, true)).toEqual({ amount: -500, marginPermille: -500 });
    expect(unitProfit(0, 100, 0, true)).toEqual({ amount: -100, marginPermille: null });
  });
});

describe("validation", () => {
  const business: BusinessInput = {
    name: "Tienda", phone: "", address: "", baseCurrency: "NIO", secondCurrency: "USD",
    exchangeRate: 36_600_000, numberFormat: "comma-dot", pricesIncludeTax: true, cashRounding: 0,
  };
  it("checks the business", () => {
    expect(checkBusiness(business)).toEqual({});
    expect(checkBusiness({ ...business, secondCurrency: null, exchangeRate: null })).toEqual({});
    expect(checkBusiness({ ...business, name: "  ", baseCurrency: "", exchangeRate: 0 }))
      .toEqual({ name: "name_required", baseCurrency: "currency_required", exchangeRate: "rate_invalid" });
    expect(checkBusiness({ ...business, secondCurrency: "NIO" })).toEqual({ secondCurrency: "currency_same" });
  });
  it("checks products and taxes", () => {
    const product = { name: "Arroz", code: null, categoryId: null, taxId: null, cost: 0, price: 2200 };
    expect(checkProduct(product)).toEqual({});
    expect(checkProduct({ ...product, name: "x".repeat(81), cost: -1, price: 1.5 }))
      .toEqual({ name: "name_too_long", cost: "cost_invalid", price: "price_invalid" });
    expect(checkTax({ name: "IVA", rate: 15000 })).toEqual({});
    expect(checkTax({ name: "IVA", rate: 100001 })).toEqual({ rate: "tax_invalid" });
  });
  it("searches without accents or case", () => expect(searchText("  AZÚCAR   Ñandú ")).toBe("azucar nandu"));
});
