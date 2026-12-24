import { describe, expect, it } from "vitest";
import { checkPresentation, checkStockMove, codeVariants, looksLikeBarcode, presentationCost, stockQuantity } from "../src/index.ts";

describe("presentations", () => {
  it("take out exactly what they hold", () => {
    expect(stockQuantity(2_000, 24_000)).toBe(48_000);
    expect(stockQuantity(3_000, 500)).toBe(1_500);
    expect(stockQuantity(1_250, 1_000)).toBe(1_250);
  });
  it("are refused when the result would not be exact", () => expect(stockQuantity(1_001, 500)).toBeNull());
  it("cost what they hold", () => {
    expect(presentationCost(1_042, 24_000)).toBe(25_008);
    expect(presentationCost(25, 500)).toBe(13);
  });
  it("need a name, a content and a price", () => {
    const box = { id: "a", name: "Caja", units: 24_000, price: 100, code: null };
    expect(checkPresentation(box)).toEqual({});
    expect(checkPresentation({ ...box, name: " ", units: 0, price: -1 })).toEqual({ name: "name_required", units: "units_invalid", price: "price_invalid" });
    expect(checkPresentation({ ...box, name: "x".repeat(41), units: 1.5 })).toEqual({ name: "presentation_name_too_long", units: "units_invalid" });
  });
});

describe("stock movements", () => {
  const move = { productId: "p", kind: "waste" as const, reason: "damaged" as const, note: "", quantity: 1_000 };
  it("need a quantity, and a note when the reason is another one", () => {
    expect(checkStockMove(move)).toEqual({});
    expect(checkStockMove({ ...move, quantity: 0 })).toEqual({ quantity: "stock_quantity" });
    expect(checkStockMove({ ...move, reason: "other" })).toEqual({ note: "note_required" });
  });
  it("refuse an unknown reason", () => {
    expect(() => checkStockMove({ ...move, reason: null })).toThrow();
    expect(() => checkStockMove({ ...move, kind: "house" })).toThrow();
  });
});

it("reads a bar code with or without its leading zero", () => {
  expect(codeVariants("012345678905")).toEqual(["012345678905", "0012345678905"]);
  expect(codeVariants("0012345678905")).toEqual(["0012345678905", "012345678905"]);
  expect(codeVariants(" 7501055363057 ")).toEqual(["7501055363057"]);
  expect(looksLikeBarcode("7501055363057")).toBe(true);
  expect(looksLikeBarcode("Coca 600")).toBe(false);
});
