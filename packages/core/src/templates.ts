import type { TaxInput } from "./models.ts";
import type { Module } from "./look.ts";
import { TAX_SCALE } from "./money.ts";

/** Suggestions to start with. They fill in the settings, where everything can be changed: no rule of the program depends on them. */
export interface CountryTemplate {
  /** ISO 3166 code. The name comes from the system, in the language in use. */
  code: string;
  currency: string;
  /** The other currency that shops usually take. */
  second: string | null;
  /** The usual sales tax. Null where there is not a single one. */
  tax: TaxInput | null;
}

/** General rates, reviewed in December 2026. */
const list: Array<[code: string, currency: string, second: string | null, tax: string | null, percent: number]> = [
  ["AR", "ARS", null, "IVA", 21],
  ["BO", "BOB", null, "IVA", 13],
  ["BR", "BRL", null, null, 0],
  ["CL", "CLP", null, "IVA", 19],
  ["CO", "COP", null, "IVA", 19],
  ["CR", "CRC", "USD", "IVA", 13],
  ["DO", "DOP", "USD", "ITBIS", 18],
  ["EC", "USD", null, "IVA", 15],
  ["ES", "EUR", null, "IVA", 21],
  ["GT", "GTQ", "USD", "IVA", 12],
  ["HN", "HNL", "USD", "ISV", 15],
  ["MX", "MXN", null, "IVA", 16],
  ["NI", "NIO", "USD", "IVA", 15],
  ["PA", "PAB", null, "ITBMS", 7],
  ["PE", "PEN", null, "IGV", 18],
  ["PY", "PYG", null, "IVA", 10],
  ["SV", "USD", null, "IVA", 13],
  ["US", "USD", null, null, 0],
  ["UY", "UYU", null, "IVA", 22],
  ["VE", "VES", "USD", "IVA", 16],
];
export const COUNTRIES: readonly CountryTemplate[] = list.map(([code, currency, second, tax, percent]) => ({
  code, currency, second, tax: tax === null ? null : { name: tax, rate: percent * TAX_SCALE },
}));

/** Kinds of shop, with the parts of the program each one does not need at first. The names of their categories are in the catalogs. */
export const SHOPS = {
  grocery: ["customers", "orders"],
  food: ["customers"],
  clothes: ["expiry"],
  hardware: ["expiry"],
  stationery: ["customers", "expiry"],
  services: ["stock", "expiry"],
} as const satisfies Record<string, readonly Module[]>;
export type Shop = keyof typeof SHOPS;
export const SHOP_KINDS = Object.keys(SHOPS) as Shop[];
