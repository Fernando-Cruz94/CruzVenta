import type { Issue } from "./models.ts";
import { checkSupplier } from "./bills.ts";
import { cleanText } from "./text.ts";

export interface CustomerInput {
  name: string;
  phone: string;
  notes: string;
}
export interface Customer extends CustomerInput {
  id: string;
  /** The list of prices for everything this customer buys. */
  priceListId: string | null;
}

/** A supplier and a customer are written down in the same way. */
export const checkCustomer = (input: CustomerInput): Partial<Record<keyof CustomerInput, Issue>> => checkSupplier(input);

export const MAX_SALE_NOTE = 200;
export const cleanNote = (text: string): string => cleanText(text).slice(0, MAX_SALE_NOTE);

/** Only the digits, so "8888-1234" is found by "88881234". */
export const phoneDigits = (text: string): string => text.replace(/\D/g, "");
