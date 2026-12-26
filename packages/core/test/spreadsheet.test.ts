import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  checkCustomer, readAmount, readProductRows, readSpreadsheet, SpreadsheetError, writeSpreadsheet, zip, type Bytes, type ReadRow, type Sheet, type SheetWords,
} from "../src/index.ts";

const bytes = (text: string) => new TextEncoder().encode(text) as Bytes;
const all = (data: Bytes) => readSpreadsheet(data, (rows) => rows);
const table = (rows: Sheet["rows"], columns: Sheet["columns"] = [{ title: "A", width: 10 }, { title: "B", width: 10, text: true }, { title: "C", width: 10 }]): Sheet => ({ name: "Hoja", columns, rows });
/** A workbook as other programs write it. */
const book = (sheet: string, more: Array<{ name: string; data: Bytes }> = [], sheets = `<sheet name="Uno" sheetId="1" r:id="rId1"/>`) => zip([
  { name: "xl/workbook.xml", data: bytes(`<workbook><sheets>${sheets}</sheets></workbook>`) },
  { name: "xl/_rels/workbook.xml.rels", data: bytes(`<Relationships><Relationship Target="worksheets/sheet1.xml" Type="x/worksheet" Id="rId1"/><Relationship Id="rId2" Type="x/sharedStrings" Target="/xl/sharedStrings.xml"/><Relationship Target="worksheets/sheet2.xml" Type="x/worksheet" Id="rId3"/></Relationships>`) },
  { name: "xl/worksheets/sheet1.xml", data: bytes(sheet) }, ...more,
]);

describe("spreadsheets", () => {
  it("come back exactly as they were written", async () => {
    const strange = `=1+1 <b> & "Ñandú" 'x' 🥤 _x0041_ ]]>`;
    const read = await all(await writeSpreadsheet([table([
      [strange, "0075010", { value: 123456, decimals: 2, money: true }], [null, "", null], [{ value: -5, decimals: 2 }, " con  espacios ", { value: 1500, decimals: 3 }],
      [{ value: 0, decimals: 0, money: true }, null, { value: 7, decimals: 0 }],
    ])]));
    expect(read).toEqual([
      { number: 1, cells: ["A", "B", "C"].map((text) => ({ kind: "text", text })) },
      { number: 2, cells: [{ kind: "text", text: strange }, { kind: "text", text: "0075010" }, { kind: "number", text: "1234.56" }] },
      { number: 4, cells: [{ kind: "number", text: "-0.05" }, { kind: "text", text: " con  espacios " }, { kind: "number", text: "1.500" }] },
      { number: 5, cells: [{ kind: "number", text: "0" }, null, { kind: "number", text: "7" }] },
    ]);
  });
  it("write moments in the time of the device, and leave out what no file can hold", async () => {
    const at = new Date(2026, 11, 26, 18, 30);
    const read = await all(await writeSpreadsheet([table([[{ at: at.toISOString() }, "a\u0000b\ud800c", null]])]));
    expect(Number(read![1]!.cells[0]!.text)).toBeCloseTo(46382 + 18.5 / 24, 6);
    expect(read![1]!.cells[1]!.text).toBe("abc");
  });
  it("are zip files with right sizes and marks", async () => {
    const file = Buffer.from(await zip([{ name: "a.txt", data: bytes("hola ".repeat(100)) }]));
    expect(file.readUInt32LE(0)).toBe(0x04034b50);
    // The known mark of this very text.
    expect(file.readUInt32LE(22)).toBe(500);
    expect(inflateRawSync(file.subarray(35, 35 + file.readUInt32LE(18))).toString()).toBe("hola ".repeat(100));
    const known = Buffer.from(await zip([{ name: "a", data: bytes("123456789") }]));
    expect(known.readUInt32LE(14)).toBe(0xcbf43926);
  });
  it("read what other programs write: shared texts, prefixes, formulas, hidden sheets and gaps", async () => {
    const shared = `<sst><si><t>Nombre</t></si><si><r><t>Pre</t></r><r><t xml:space="preserve">cio </t></r><rPh sb="0" eb="1"><t>no</t></rPh></si><si/><si><t>Az&#250;car &amp; sal_x000D_</t></si></sst>`;
    const sheet = `<x:worksheet><x:sheetData><x:row r="3"><x:c r="A3" t="s"><x:v>0</x:v></x:c><x:c t="s" r="C3"><x:v>1</x:v></x:c></x:row>
      <x:row/><x:row r="9"><x:c r="A9" t="s"><x:v>3</x:v></x:c><x:c r="B9" s="4"/><x:c r="C9"><x:f>A1&gt;2</x:f><x:v>1.25E1</x:v></x:c><x:c r="D9" t="e"><x:v>#N/A</x:v></x:c><x:c r="E9" t="str"><x:f>B1</x:f><x:v>hola</x:v></x:c></x:row></x:sheetData></x:worksheet>`;
    const more = [{ name: "xl/sharedStrings.xml", data: bytes(shared) }, { name: "xl/worksheets/sheet2.xml", data: bytes(`<worksheet><sheetData><row><c><v>1</v></c></row></sheetData></worksheet>`) }];
    expect(await all(await book(sheet, more))).toEqual([
      { number: 3, cells: [{ kind: "text", text: "Nombre" }, null, { kind: "text", text: "Precio " }] },
      { number: 9, cells: [{ kind: "text", text: "Azúcar & sal\r" }, null, { kind: "number", text: "1.25E1" }, { kind: "error", text: "#N/A" }, { kind: "text", text: "hola" }] },
    ]);
    const hidden = await book(sheet, more, `<sheet name="No" state="hidden" r:id="rId1"/><sheet name="Sí" r:id="rId3"/>`);
    expect(await all(hidden)).toEqual([{ number: 1, cells: [{ kind: "number", text: "1" }] }]);
  });
  it("explain why a file cannot be read", async () => {
    const reason = (data: Bytes) => all(data).then(() => "read", (error: unknown) => (error instanceof SpreadsheetError ? error.reason : String(error)));
    expect(await reason(bytes("Nombre,Precio"))).toBe("not_excel");
    expect(await reason(new Uint8Array(0))).toBe("not_excel");
    expect(await reason(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 1]))).toBe("old");
    expect(await reason(await zip([{ name: "word/document.xml", data: bytes("<x/>") }]))).toBe("not_excel");
    const good = await writeSpreadsheet([table([["a", "b", null]])]);
    expect(await reason(good.slice(0, good.length - 40))).toBe("damaged");
    const broken = good.slice();
    broken[Buffer.from(broken).indexOf("xl/worksheets/sheet1.xml") + 60]! ^= 1;
    expect(await reason(broken)).toBe("damaged");
    const huge = await zip([{ name: "xl/workbook.xml", data: new Uint8Array(130 * 1024 * 1024) }]);
    expect(huge.length).toBeLessThan(1_000_000);
    expect(await reason(huge)).toBe("too_big");
  });
});

const words: SheetWords = {
  columns: {
    name: ["Nombre", "Producto"], code: ["Código"], category: ["Categoría"], price: ["Precio", "Precio de venta"], cost: ["Costo"], tax: ["Impuesto"], unit: ["Unidad"], stock: ["Existencias"], minStock: ["Mínimo"],
  },
  units: [{ unit: "unit", words: ["Unidad"] }, { unit: "lb", words: ["Libra", "lb"] }],
};
const business = { baseCurrency: "NIO", numberFormat: "comma-dot" as const };
const row = (number: number, ...cells: Array<string | number | null>): ReadRow =>
  ({ number, cells: cells.map((cell) => (cell === null ? null : { kind: typeof cell === "number" ? "number" as const : "text" as const, text: String(cell) })) });

describe("products of a file", () => {
  it("are found under titles written in many ways", () => {
    const rows = readProductRows([
      row(1, "Mi lista de precios"), row(3, "CODIGO", null, "producto *", "Precio de Venta (C$)", "Notas", "existencias"),
      row(4, 7501234567890, null, " Cola  600 ", 15.5, "x", 12), row(5, "0075", null, "Queso", "C$ 1,200.50", null, null), row(6, null, null, null, null, "solo una nota"),
    ], words, business)!;
    expect(rows).toMatchObject([
      { row: 4, name: "Cola 600", code: "7501234567890", price: 1550, stock: 12_000, cost: null, category: null, problem: null },
      { row: 5, name: "Queso", code: "0075", price: 120_050, stock: null, problem: null },
    ]);
    expect(rows).toHaveLength(2);
    expect(readProductRows([row(1, "Fecha", "Total")], words, business)).toBeNull();
    expect(readProductRows([], words, business)).toBeNull();
  });
  it("say which cell is wrong", () => {
    const title = row(1, "Nombre", "Código", "Categoría", "Precio", "Costo", "Unidad", "Existencias", "Mínimo");
    const check = (...cells: Array<string | number | null>) => readProductRows([title, row(2, ...cells)], words, business)![0]!;
    const issue = (...cells: Array<string | number | null>) => check(...cells).problem?.issue;
    expect(issue(null, null, "Bebidas", 5)).toBe("name_required");
    expect(issue("x".repeat(81))).toBe("name_too_long");
    expect(issue("A", "9".repeat(65))).toBe("code_too_long");
    expect(issue("A", null, "c".repeat(81))).toBe("category_too_long");
    expect(check("A", null, null, "1,50")).toMatchObject({ price: null, problem: { row: 2, name: "A", issue: "price_invalid", detail: "1,50" } });
    expect(issue("A", null, null, -1)).toBe("price_invalid");
    expect(issue("A", null, null, 1e12)).toBe("price_invalid");
    expect(issue("A", null, null, 1, "doce")).toBe("cost_invalid");
    expect(issue("A", null, null, 1, 1, "caja")).toBe("unit_unknown");
    expect(issue("A", null, null, 1, 1, "LIBRA", 1, -2)).toBe("min_invalid");
    // What there is may be below zero in a file made here. Whoever uses it decides.
    expect(check("A", null, null, 1, 1, "lb", -2)).toMatchObject({ unit: "lb", stock: null, badStock: "-2", problem: null });
    const [broken] = readProductRows([title, { number: 2, cells: [{ kind: "error", text: "#REF!" }] }], words, business)!;
    expect(broken!.problem).toMatchObject({ issue: "cell_error", detail: "#REF!" });
  });
  it("read numbers as they are shown and never guess a text", () => {
    const read = (value: string | number, decimals = 2, format: "comma-dot" | "dot-comma" = "comma-dot") => readAmount({ kind: typeof value === "number" ? "number" : "text", text: String(value) }, decimals, format, "NIO");
    expect(read(1.005)).toBe(101);
    expect(read(-1.005)).toBe(-101);
    expect(read(0.1 + 0.2)).toBe(30);
    expect(read(10 / 3)).toBe(333);
    expect(read(8.115)).toBe(812);
    expect(read("1.234,5", 2, "dot-comma")).toBe(123_450);
    expect(read("1,5", 2)).toBeNull();
    expect(read("NIO 5")).toBe(500);
    expect(read("-3")).toBe(-300);
    expect(read("5 lb")).toBeNull();
    expect(readAmount({ kind: "number", text: "1.25E+3" }, 0, "comma-dot")).toBe(1250);
    expect(readAmount({ kind: "number", text: "1E+30" }, 2, "comma-dot")).toBeNull();
    for (let cents = 0; cents < 100_000; cents += 7) expect(read(cents / 100)).toBe(cents);
  });
});

it("checks customers", () => {
  expect(checkCustomer({ name: " ", phone: "", notes: "" })).toEqual({ name: "name_required" });
  expect(checkCustomer({ name: "María", phone: "1".repeat(41), notes: "n".repeat(201) })).toEqual({ phone: "text_too_long", notes: "text_too_long" });
});
