import { CATEGORY_COLORS, SHOPS, type CountryTemplate, type Shop } from "@cruzventa/core";
import type { Start } from "@cruzventa/db";
import type { Language, Translate } from "./i18n/index.ts";

/** What a new business gets for its country and its kind of shop. */
export function starter(t: Translate, country: CountryTemplate | null, shop: Shop | null): Start {
  return {
    taxes: country?.tax ? [country.tax] : [],
    categories: shop ? t(`shop_${shop}_categories`).split("|").map((name, n) => ({ name, color: CATEGORY_COLORS[n % CATEGORY_COLORS.length]! })) : [],
    modulesOff: shop ? SHOPS[shop] : [],
  };
}

/** Names from the system, so there is no list of countries to translate. */
export function countryNames(language: Language): (code: string) => string {
  const names = new Intl.DisplayNames([language], { type: "region" });
  return (code) => names.of(code) ?? code;
}
