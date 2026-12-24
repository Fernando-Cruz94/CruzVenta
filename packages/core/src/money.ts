/** Money is always an integer count of the currency's smallest unit. Never a float. */
export type Minor = number;

export type NumberFormat = "comma-dot" | "dot-comma";

export const MAX_MINOR: Minor = 99_999_999_999;

/** Exchange rate and tax rate are stored as integers scaled by these factors. */
export const RATE_SCALE = 1_000_000;
export const RATE_DECIMALS = 6;
export const TAX_SCALE = 1_000;
export const TAX_DECIMALS = 3;

const separators = (format: NumberFormat) =>
  format === "comma-dot" ? { group: ",", decimal: "." } : { group: ".", decimal: "," };

/** Rounds num/den half away from zero, exactly. */
export function divideRounded(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new RangeError("Denominator must be positive");
  const abs = num < 0n ? -num : num;
  const result = (abs * 2n + den) / (den * 2n);
  return num < 0n ? -result : result;
}

function toSafeNumber(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError("Amount is too large");
  return result;
}

/**
 * Parses what a person typed into an integer with `decimals` implied places.
 * Returns null when the text is not clearly a number: it never guesses, so
 * "1,50" in a format that uses the dot for decimals is rejected, not read as 150.
 */
export function parseScaled(text: string, decimals: number, format: NumberFormat): number | null {
  const { group, decimal } = separators(format);
  const clean = text.trim();
  if (!clean) return null;
  const parts = clean.split(decimal);
  if (parts.length > 2) return null;
  const [whole = "", fraction = ""] = parts;
  if (!whole && !fraction) return null;
  if (!/^\d*$/.test(fraction) || fraction.length > decimals) return null;
  const groups = whole.split(group);
  const grouped = groups.length > 1;
  if (grouped && !(/^\d{1,3}$/.test(groups[0]!) && groups.slice(1).every((g) => /^\d{3}$/.test(g)))) return null;
  if (!grouped && !/^\d*$/.test(whole)) return null;
  const digits = `${groups.join("")}${fraction.padEnd(decimals, "0")}`;
  const value = Number(digits);
  return Number.isSafeInteger(value) ? value : null;
}

export function parseMoney(text: string, decimals: number, format: NumberFormat): Minor | null {
  const value = parseScaled(text, decimals, format);
  return value !== null && value <= MAX_MINOR ? value : null;
}

/** Formats an integer with implied decimals. `minDecimals` lets rates drop trailing zeros. */
export function formatScaled(
  value: number,
  decimals: number,
  format: NumberFormat,
  options: { grouping?: boolean; minDecimals?: number } = {},
): string {
  const { grouping = true, minDecimals = decimals } = options;
  if (!Number.isSafeInteger(value)) throw new RangeError("Value must be a safe integer");
  const { group, decimal } = separators(format);
  const digits = String(Math.abs(value)).padStart(decimals + 1, "0");
  const cut = digits.length - decimals;
  let whole = digits.slice(0, cut);
  let fraction = digits.slice(cut);
  while (fraction.length > minDecimals && fraction.endsWith("0")) fraction = fraction.slice(0, -1);
  if (grouping) whole = whole.replace(/\B(?=(\d{3})+$)/g, group);
  return `${value < 0 ? "-" : ""}${whole}${fraction ? decimal + fraction : ""}`;
}

/** Converts secondary currency to base currency. `rate` is base units per one secondary unit. */
export function secondToBase(amount: Minor, rate: number, secondDecimals: number, baseDecimals: number): Minor {
  const num = BigInt(amount) * BigInt(rate) * 10n ** BigInt(baseDecimals);
  return toSafeNumber(divideRounded(num, BigInt(RATE_SCALE) * 10n ** BigInt(secondDecimals)));
}

export function baseToSecond(amount: Minor, rate: number, secondDecimals: number, baseDecimals: number): Minor {
  if (rate <= 0) throw new RangeError("Exchange rate must be positive");
  const num = BigInt(amount) * BigInt(RATE_SCALE) * 10n ** BigInt(secondDecimals);
  return toSafeNumber(divideRounded(num, BigInt(rate) * 10n ** BigInt(baseDecimals)));
}

/** Tax contained in, or added to, a price. `taxRate` is a percentage times TAX_SCALE. */
export function taxOf(price: Minor, taxRate: number, included: boolean): Minor {
  const full = BigInt(100 * TAX_SCALE);
  const rate = BigInt(taxRate);
  return toSafeNumber(divideRounded(BigInt(price) * rate, included ? full + rate : full));
}

export interface Profit {
  amount: Minor;
  /** Share of the price before tax, in tenths of a percent. Null when that price is zero. */
  marginPermille: number | null;
}

/** What the business keeps per unit: price without tax, minus cost. */
export function unitProfit(price: Minor, cost: Minor, taxRate: number, taxIncluded: boolean): Profit {
  const net = taxIncluded ? price - taxOf(price, taxRate, true) : price;
  const amount = net - cost;
  return {
    amount,
    marginPermille: net > 0 ? toSafeNumber(divideRounded(BigInt(amount) * 1000n, BigInt(net))) : null,
  };
}
