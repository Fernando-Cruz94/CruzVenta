/** Trims and collapses inner spaces. */
export const cleanText = (text: string): string => text.normalize("NFC").trim().replace(/\s+/g, " ");

/** Lowercase and accent-free, so "azucar" finds "Azúcar". */
export const searchText = (text: string): string =>
  cleanText(text).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
