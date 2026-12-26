import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BRAND_COLORS, checkCategory, checkTax, COUNTRIES, findCurrency, MODULES, SHOP_KINDS } from "@cruzventa/core";
import { CATALOGS, translator, type Language } from "../src/i18n/index.ts";
import { countryNames, starter } from "../src/starter.ts";

const css = readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8");
const [light, dark] = [/^:root \{([^}]*)/m, /^:root\[data-theme="dark"\] \{([^}]*)/m].map((one) => one.exec(css)![1]!);
const token = (block: string, name: string) => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(block)![1]!;
const shine = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, n) => sum + c * [0.2126, 0.7152, 0.0722][n]!, 0);
const contrast = (a: string, b: string) => { const [x, y] = [shine(a), shine(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

describe("the color of a business", () => {
  it.each(BRAND_COLORS.flatMap((color) => [[color, "light"], [color, "dark"]] as const))("%s can be read in %s", (color, theme) => {
    const base = theme === "light" ? light! : dark!;
    const own = new RegExp(theme === "light" ? `^\\[data-brand="${color}"\\] \\{([^}]*)` : `\\[data-theme="dark"\\] \\[data-brand="${color}"\\] \\{([^}]*)`, "m").exec(css)![1]!;
    const [primary, soft] = [token(own, "primary"), token(own, "soft")];
    for (const [text, back] of [[primary, token(base, "card")], [primary, token(base, "bg")], [primary, soft], [token(base, "on-primary"), primary], [token(base, "ink"), soft]]) {
      expect(contrast(text!, back!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("templates", () => {
  const languages = Object.keys(CATALOGS) as Language[];
  it("only suggest what the program accepts", () => {
    for (const { code, currency, second, tax } of COUNTRIES) {
      expect(findCurrency(currency), code).toBeDefined();
      if (second) expect(findCurrency(second), code).toBeDefined();
      expect(second).not.toBe(currency);
      if (tax) expect(checkTax(tax), code).toEqual({});
    }
    expect(new Set(COUNTRIES.map((one) => one.code)).size).toBe(COUNTRIES.length);
  });
  it.each(languages)("have names and categories in %s", (language) => {
    const names = COUNTRIES.map((one) => countryNames(language)(one.code));
    expect(names.every((name) => name.length > 2)).toBe(true);
    for (const shop of SHOP_KINDS) {
      const { categories, modulesOff } = starter(translator(language), COUNTRIES[0]!, shop);
      expect(categories.length).toBeGreaterThan(1);
      expect(new Set(categories.map((one) => one.name)).size).toBe(categories.length);
      for (const one of categories) expect(checkCategory(one)).toEqual({});
      expect(modulesOff.every((one) => MODULES.includes(one))).toBe(true);
    }
  });
  it("add nothing when nothing is chosen", () => expect(starter(translator("es"), null, null)).toEqual({ taxes: [], categories: [], modulesOff: [] }));
});
