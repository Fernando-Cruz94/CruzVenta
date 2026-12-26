import { cleanText } from "./text.ts";

/** What the bars say: "1" is dark. `text` is what is written below them. */
export interface Barcode {
  modules: string;
  text: string;
  /** Empty space each side needs, in modules. */
  quiet: number;
}

const LEFT = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const flip = (code: string) => code.replace(/./g, (bit) => (bit === "0" ? "1" : "0"));
const RIGHT = LEFT.map(flip);
const OTHER = RIGHT.map((code) => [...code].reverse().join(""));
/** Which of the first digits use the other codes, for each value of the digit without bars. */
const PARITY = ["000000", "001011", "001101", "001110", "010011", "011001", "011100", "010101", "010110", "011010"];

/** The last digit of a retail code, worked out from the others. */
export function checkDigit(digits: string): number {
  const sum = [...digits].reverse().reduce((all, digit, n) => all + Number(digit) * (n % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10;
}
const isRetail = (code: string) => /^(\d{8}|\d{12}|\d{13})$/.test(code) && checkDigit(code.slice(0, -1)) === Number(code.at(-1));

function ean(code: string): string {
  const digits = [...code].map(Number);
  if (digits.length === 8) return `101${digits.slice(0, 4).map((d) => LEFT[d]).join("")}01010${digits.slice(4).map((d) => RIGHT[d]).join("")}101`;
  const parity = PARITY[digits[0]!]!;
  return `101${digits.slice(1, 7).map((d, n) => (parity[n] === "1" ? OTHER : LEFT)[d]).join("")}01010${digits.slice(7).map((d) => RIGHT[d]).join("")}101`;
}

/** Widths of bars and spaces of Code 128, from value 0 to the three starts and the stop. */
const WIDTHS = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 "
  + "311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 "
  + "231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 "
  + "221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 "
  + "411131 211412 211214 211232 2331112").split(" ");
const [TO_C, START_B, START_C, STOP] = [99, 104, 105, 106];

function code128(text: string): string {
  const letters = (part: string) => [...part].map((letter) => letter.charCodeAt(0) - 32);
  const pairs = (part: string) => (part.match(/../g) ?? []).map(Number);
  const odd = text.length % 2;
  // Two digits fit in the space of one letter.
  const values = !/^\d{4,}$/.test(text) ? [START_B, ...letters(text)] : odd ? [START_B, ...letters(text[0]!), TO_C, ...pairs(text.slice(1))] : [START_C, ...pairs(text)];
  const check = values.reduce((sum, value, n) => sum + value * Math.max(1, n), 0) % 103;
  return [...values, check, STOP].map((value) => [...WIDTHS[value!]!].map((width, n) => (n % 2 ? "0" : "1").repeat(Number(width))).join("")).join("");
}

/** The bars of a code, or null when it has letters no reader knows. */
export function barcode(code: string): Barcode | null {
  const text = cleanText(code);
  if (isRetail(text)) return { modules: ean(text.length === 12 ? `0${text}` : text), text, quiet: 11 };
  return /^[ -~]+$/.test(text) ? { modules: code128(text), text, quiet: 10 } : null;
}

/** A code for something that came without one. Those that start with 2 are kept for the inside of each shop. */
export function newStoreCode(): string {
  const random = crypto.getRandomValues(new Uint32Array(2));
  const body = `2${String(random[0]! % 1_000_000).padStart(6, "0")}${String(random[1]! % 100_000).padStart(5, "0")}`;
  return body + checkDigit(body);
}
