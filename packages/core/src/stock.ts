import { divideRounded, MAX_MINOR, type Minor } from "./money.ts";
import type { Issue } from "./models.ts";
import { QUANTITY_SCALE } from "./sale.ts";
import { cleanText } from "./text.ts";

/** How a product is counted. Everything but "unit" can be sold in parts. */
export const UNITS = ["unit", "lb", "oz", "kg", "g", "gal", "l", "ml", "m"] as const;
export type Unit = (typeof UNITS)[number];

/** Stock uses the same scale as sales: 1 unit is QUANTITY_SCALE. */
export const MAX_STOCK = 9_999_999 * QUANTITY_SCALE;
export const MAX_PRESENTATION = 100_000 * QUANTITY_SCALE;

/** Another way to sell the same product: a box of 24, half a pound. */
export interface PresentationInput {
  id: string;
  name: string;
  /** How much of the product it holds. */
  units: number;
  price: Minor;
  code: string | null;
}
export type Presentation = PresentationInput;

export type StockKind = "initial" | "received" | "sale" | "waste" | "house" | "adjust" | "count" | "refund" | "purchase" | "unpurchase"
  /** Sold as part of a combo. */
  | "combo";
/** Movements a person writes down one by one. */
export type StockMoveKind = "received" | "waste" | "house";
export const WASTE_REASONS = ["damaged", "expired", "lost", "other"] as const;
export type WasteReason = (typeof WASTE_REASONS)[number];

export const sellsParts = (unit: Unit): boolean => unit !== "unit";

/** What leaves the stock, or null when it would not be exact. */
export function stockQuantity(quantity: number, units: number): number | null {
  const total = BigInt(quantity) * BigInt(units);
  return total % BigInt(QUANTITY_SCALE) === 0n ? Number(total / BigInt(QUANTITY_SCALE)) : null;
}

export const presentationCost = (cost: Minor, units: number): Minor =>
  Number(divideRounded(BigInt(cost) * BigInt(units), BigInt(QUANTITY_SCALE)));

const inRange = (value: number, min: number, max: number) => Number.isSafeInteger(value) && value >= min && value <= max;

export const isStockAmount = (value: number): boolean => inRange(value, 0, MAX_STOCK);

export function checkPresentation(input: PresentationInput): Partial<Record<"name" | "units" | "price" | "code", Issue>> {
  const name = cleanText(input.name);
  return {
    ...(!name ? { name: "name_required" as const } : name.length > 40 && { name: "presentation_name_too_long" as const }),
    ...(!inRange(input.units, 1, MAX_PRESENTATION) && { units: "units_invalid" as const }),
    ...(!inRange(input.price, 0, MAX_MINOR) && { price: "price_invalid" as const }),
    ...(cleanText(input.code ?? "").length > 64 && { code: "code_too_long" as const }),
  };
}

export interface StockMoveInput {
  productId: string;
  kind: StockMoveKind;
  reason: WasteReason | null;
  note: string;
  /** Always positive: the kind says whether it comes in or goes out. */
  quantity: number;
  /** The day what came in expires. */
  expires?: string | null;
}

export function checkStockMove({ kind, reason, note, quantity }: StockMoveInput): { quantity?: Issue; note?: Issue } {
  const clean = cleanText(note);
  const known = kind === "waste" ? reason !== null && WASTE_REASONS.includes(reason) : (kind === "received" || kind === "house") && reason === null;
  if (!known) throw new RangeError("Unknown movement");
  return {
    ...(!inRange(quantity, 1, MAX_STOCK) && { quantity: "stock_quantity" as const }),
    ...(reason === "other" && !clean ? { note: "note_required" as const } : clean.length > 200 && { note: "text_too_long" as const }),
  };
}

/** The same bar code is read with or without a leading zero, depending on the reader. */
export function codeVariants(text: string): string[] {
  const code = cleanText(text);
  if (/^0\d{12}$/.test(code)) return [code, code.slice(1)];
  if (/^\d{12}$/.test(code)) return [code, `0${code}`];
  return [code];
}

/** True for what looks like a printed bar code and not like a name. */
export const looksLikeBarcode = (text: string): boolean => /^\d{7,14}$/.test(text.trim());

/** What can be sold: without what is kept aside for somebody. Null when it is not followed. */
export const freeStock = ({ stock, reserved }: { stock: number | null; reserved: number }): number | null => (stock === null ? null : stock - reserved);
