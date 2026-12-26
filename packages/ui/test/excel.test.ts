import { describe, expect, it } from "vitest";
import { PRODUCT_COLUMNS, readProductRows, readSpreadsheet, UNITS } from "@cruzventa/core";
import { sheetWords, templateFile } from "../src/excel.ts";
import { translator } from "../src/i18n/index.ts";

const business = { baseCurrency: "NIO", numberFormat: "comma-dot" as const };

describe("the product template", () => {
  it.each(["es", "en"] as const)("is found empty in %s", async (language) => {
    const { name, data } = await templateFile(translator(language), ["IVA"]);
    expect(name).toMatch(/^[\p{L} ]+\.xlsx$/u);
    expect(await readSpreadsheet(data, (rows) => readProductRows(rows, sheetWords(), business))).toEqual([]);
  });
  it("never calls two columns or two units the same", () => {
    const { columns, units } = sheetWords();
    const owners = new Map<string, string>();
    for (const [column, words] of [...PRODUCT_COLUMNS.map((one) => [`column ${one}`, columns[one]] as const), ...UNITS.map((one) => [`unit ${one}`, units.find((all) => all.unit === one)!.words] as const)]) {
      for (const word of words) {
        const key = `${column.split(" ")[0]} ${word.toLowerCase()}`;
        expect([undefined, column], word).toContain(owners.get(key));
        owners.set(key, column);
      }
    }
  });
});
