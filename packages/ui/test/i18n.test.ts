import { describe, expect, it } from "vitest";
import { CATEGORY_COLORS, CURRENCIES } from "@cruzventa/core";
import { CATALOGS, translator } from "../src/i18n/index.ts";

const slots = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();

describe("catalogs", () => {
  const { es, ...others } = CATALOGS;
  it.each(Object.entries(others))("%s has the same keys and slots as es", (_, catalog) => {
    expect(Object.keys(catalog).sort()).toEqual(Object.keys(es).sort());
    for (const [key, text] of Object.entries(catalog)) {
      expect(text.trim(), key).not.toBe("");
      expect(slots(text), key).toEqual(slots(es[key as keyof typeof es]));
    }
  });
  it("names every currency and color", () => {
    for (const { code } of CURRENCIES) expect(es).toHaveProperty(`currency_${code}`);
    for (const color of CATEGORY_COLORS) expect(es).toHaveProperty(`color_${color}`);
  });
  it("fills in values as plain text", () => {
    expect(translator("es")("product_count", { count: 3 })).toBe("3 productos");
    expect(translator("en")("tax_remove_title", { name: "$& {x}" })).toBe("Remove $& {x}?");
  });
});
