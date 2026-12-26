import type { Minor } from "./money.ts";
import { MAX_STOCK } from "./stock.ts";
import { cleanText, searchText } from "./text.ts";

// Variants: each size or color is a product of its own, with its price, its code and its stock. The group only holds them together.

export const MAX_VARIANTS = 100;
export const MAX_NAME = 80;
/** One product of a group: its size and, if there is one, its color. */
export type VariantValues = readonly [first: string, second: string];
export interface VariantGroup {
  id: string;
  name: string;
  /** What tells them apart: "Size". The second can be empty. */
  firstName: string;
  secondName: string;
}
/** What a list shows of a whole group. */
export interface GroupSummary {
  id: string;
  name: string;
  count: number;
  minPrice: Minor;
  maxPrice: Minor;
  /** What can be sold of the ones that follow it, all together. Null when none does. */
  stock: number | null;
}

/** "S, M, L" written by a person. Something repeated counts once. */
export function readValues(text: string): string[] {
  const values = new Map<string, string>();
  for (const value of text.split(/[,;\n]/).map(cleanText)) if (value && !values.has(searchText(value))) values.set(searchText(value), value);
  return [...values.values()];
}
export const variantLabel = ([first, second]: VariantValues): string => (second ? `${first} · ${second}` : first);
export const variantName = (group: string, values: VariantValues): string => `${group} · ${variantLabel(values)}`;
export const crossValues = (first: readonly string[], second: readonly string[]): VariantValues[] =>
  first.flatMap((one) => (second.length ? second.map((other): VariantValues => [one, other]) : [[one, ""] as const]));
export const isSameVariant = (a: VariantValues, b: VariantValues): boolean => searchText(a[0]) === searchText(b[0]) && searchText(a[1]) === searchText(b[1]);

// Combos: a product made of others. It has no stock of its own: selling it takes out what it is made of.

export const MAX_COMBO = 30;
export interface ComboItem {
  productId: string;
  /** Of that product, times QUANTITY_SCALE. */
  quantity: number;
}
export const areComboItemsValid = (items: readonly ComboItem[]): boolean => items.length <= MAX_COMBO
  && new Set(items.map((item) => item.productId)).size === items.length
  && items.every(({ quantity }) => Number.isSafeInteger(quantity) && quantity > 0 && quantity <= MAX_STOCK);
