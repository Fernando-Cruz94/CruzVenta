import type { PointsRule } from "./points.ts";
import type { BrandColor, Module } from "./look.ts";
import type { Minor, NumberFormat } from "./money.ts";
import { findCurrency } from "./currencies.ts";
import { MAX_MINOR, RATE_SCALE, TAX_SCALE } from "./money.ts";
import { checkPresentation, isStockAmount, UNITS, type PresentationInput, type Unit } from "./stock.ts";
import { cleanText } from "./text.ts";
import type { GroupSummary } from "./variants.ts";

export interface BusinessInput {
  name: string;
  phone: string;
  address: string;
  baseCurrency: string;
  secondCurrency: string | null;
  /** Base units per one secondary unit, times RATE_SCALE. */
  exchangeRate: number | null;
  numberFormat: NumberFormat;
  pricesIncludeTax: boolean;
  /** Smallest amount of the main currency used in cash. Zero turns rounding off. */
  cashRounding: Minor;
  /** What the ticket says at the end. Left out, it stays as it was. */
  ticketMessage?: string;
}
export interface Business extends BusinessInput {
  ticketMessage: string;
  color: BrandColor;
  /** Null while the shop gives no points. */
  points: PointsRule | null;
  /** The parts of the program that are hidden. */
  modulesOff: Module[];
  id: string;
  updatedAt: string;
}

export interface TaxInput {
  name: string;
  /** Percentage times TAX_SCALE. */
  rate: number;
}
export interface Tax extends TaxInput {
  id: string;
}

export const CATEGORY_COLORS = ["clay", "blue", "ochre", "berry", "teal", "plum", "slate", "moss"] as const;
export type CategoryColor = (typeof CATEGORY_COLORS)[number];

export interface CategoryInput {
  name: string;
  color: CategoryColor;
}
export interface Category extends CategoryInput {
  id: string;
}

export interface ProductInput {
  name: string;
  code: string | null;
  categoryId: string | null;
  taxId: string | null;
  /** Of one unit of the product. */
  cost: Minor;
  price: Minor;
  // The rest can be left out: it keeps what the product already had.
  unit?: Unit;
  tracked?: boolean;
  /** What there is right now. Only used when the product starts to be tracked. */
  startStock?: number;
  /** Warns from this amount down; null for no warning. */
  minStock?: number | null;
  presentations?: PresentationInput[];
}
export interface Product {
  id: string;
  name: string;
  code: string | null;
  categoryId: string | null;
  taxId: string | null;
  cost: Minor;
  price: Minor;
  unit: Unit;
  /** The sum of its movements, or null when it is not tracked. */
  stock: number | null;
  /** The part of the stock that is kept aside in orders and layaways. */
  reserved: number;
  minStock: number | null;
  presentationCount: number;
  /** Of a variant: its group, and what makes it different, like "M · Blue". */
  groupId: string | null;
  variant: string | null;
  /** Only in lists that show each group once. */
  group?: GroupSummary;
  /** How many products a combo is made of. Zero for the rest. */
  comboCount: number;
  /** How many combos can be sold with what there is. Null when nothing it has is followed. */
  comboLeft: number | null;
  /** Changes with every new photo; null when there is none. */
  photoVersion: string | null;
}

export type Issue =
  | "name_required" | "name_too_long" | "text_too_long" | "code_too_long"
  | "currency_required" | "currency_same" | "currency_prices_too_big" | "currency_orders" | "rate_invalid" | "tax_invalid"
  | "cost_invalid" | "price_invalid" | "price_required" | "rounding_invalid"
  | "amount_required" | "note_required" | "stock_quantity" | "units_invalid" | "presentation_name_too_long" | "presentation_invalid" | "unit_invalid"
  | "user_name_too_long" | "pin_invalid" | "discount_invalid" | "card_number"
  | "promo_name_too_long" | "promo_percent" | "promo_units" | "promo_category" | "promo_items" | "promo_reward" | "promo_days"
  | "customer_required" | "day_invalid";
export type Issues<T> = Partial<Record<keyof T, Issue>>;

const isAmount = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= MAX_MINOR;

function nameIssue(name: string): Issue | undefined {
  const clean = cleanText(name);
  if (!clean) return "name_required";
  return clean.length > 80 ? "name_too_long" : undefined;
}

function compact<T>(issues: Issues<T>): Issues<T> {
  return Object.fromEntries(Object.entries(issues).filter(([, issue]) => issue)) as Issues<T>;
}

export function checkBusiness(input: BusinessInput): Issues<BusinessInput> {
  const second = input.secondCurrency;
  const rate = input.exchangeRate;
  return compact<BusinessInput>({
    name: nameIssue(input.name),
    phone: cleanText(input.phone).length > 40 ? "text_too_long" : undefined,
    address: cleanText(input.address).length > 200 ? "text_too_long" : undefined,
    baseCurrency: findCurrency(input.baseCurrency) ? undefined : "currency_required",
    secondCurrency:
      second === null ? undefined
        : !findCurrency(second) ? "currency_required"
          : second === input.baseCurrency ? "currency_same" : undefined,
    exchangeRate:
      second !== null && !(rate !== null && Number.isSafeInteger(rate) && rate > 0 && rate <= 1_000_000 * RATE_SCALE)
        ? "rate_invalid" : undefined,
    cashRounding: isAmount(input.cashRounding) ? undefined : "rounding_invalid",
    ticketMessage: cleanText(input.ticketMessage ?? "").length > 200 ? "text_too_long" : undefined,
  });
}

export function checkTax(input: TaxInput): Issues<TaxInput> {
  const valid = Number.isSafeInteger(input.rate) && input.rate >= 0 && input.rate <= 100 * TAX_SCALE;
  return compact<TaxInput>({ name: nameIssue(input.name), rate: valid ? undefined : "tax_invalid" });
}

export function checkCategory(input: CategoryInput): Issues<CategoryInput> {
  return compact<CategoryInput>({ name: nameIssue(input.name) });
}

export function checkProduct(input: ProductInput): Issues<ProductInput> {
  return compact<ProductInput>({
    name: nameIssue(input.name),
    code: input.code !== null && cleanText(input.code).length > 64 ? "code_too_long" : undefined,
    cost: isAmount(input.cost) ? undefined : "cost_invalid",
    price: isAmount(input.price) ? undefined : "price_invalid",
    unit: input.unit === undefined || UNITS.includes(input.unit) ? undefined : "unit_invalid",
    startStock: input.startStock === undefined || isStockAmount(input.startStock) ? undefined : "stock_quantity",
    minStock: input.minStock === undefined || input.minStock === null || isStockAmount(input.minStock) ? undefined : "stock_quantity",
    presentations: input.presentations?.some((item) => Object.keys(checkPresentation(item)).length) ? "presentation_invalid" : undefined,
  });
}
