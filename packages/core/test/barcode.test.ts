import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { deflateSync, inflateSync } from "node:zlib";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { beforeAll, describe, expect, it } from "vitest";
import { barcode, checkDigit, codeVariants, LABEL_SIZES, labelPlace, labelsPerSheet, newStoreCode, PAPERS, readValues, crossValues, areComboItemsValid, THINNEST, variantName, writePdf, type LabelSize, type Paper } from "../src/index.ts";

/** Draws the bars and reads them with the same reader the camera uses. */
async function read(code: string) {
  const { modules, quiet } = barcode(code)!;
  const [scale, height] = [3, 60];
  const width = (modules.length + 2 * quiet) * scale;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (modules[Math.floor(x / scale) - quiet] === "1") data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
  const [found] = await readBarcodes({ data, width, height, colorSpace: "srgb" } as ImageData, { formats: ["EAN13", "EAN8", "UPCA", "Code128"], tryHarder: true });
  return found?.isValid ? { text: found.text, format: found.format } : null;
}

describe("bar codes", () => {
  beforeAll(async () => {
    const file = readFileSync(createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm"));
    await prepareZXingModule({ overrides: { wasmBinary: file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer }, fireImmediately: true });
  });
  it("can be read back, whatever they say", async () => {
    const letters = Array.from({ length: 95 }, (_, n) => String.fromCharCode(32 + n)).join("");
    const codes = ["4006381333931", "7501031311309", "96385074", "036000291452", "A-1", "caja 24", "1234", "12345", "00123456789", "75010313113091", "4006381333930",
      ...(letters.match(/.{1,19}/g) ?? []).map((part) => `x${part}x`), ...Array.from({ length: 50 }, (_, n) => `${String(n * 2).padStart(2, "0")}${String(n * 2 + 1).padStart(2, "0")}`)];
    for (const code of codes) expect(codeVariants((await read(code))?.text ?? ""), code).toContain(code);
  });
  it("makes codes for the shop that are read as retail codes", async () => {
    const codes = new Set(Array.from({ length: 200 }, newStoreCode));
    expect(codes.size).toBe(200);
    for (const code of codes) expect(code).toMatch(/^2\d{12}$/);
    for (const code of [...codes].slice(0, 20)) expect(await read(code)).toMatchObject({ text: code, format: "EAN13" });
    expect(checkDigit("400638133393")).toBe(1);
  });
  it("has no bars for letters a reader does not know", () => {
    expect(barcode("piña")).toBeNull();
    expect(barcode("")).toBeNull();
  });
});

describe("sheets", () => {
  it("puts every label inside the paper, without touching another", () => {
    for (const paper of Object.keys(PAPERS) as Paper[]) for (const size of Object.keys(LABEL_SIZES) as LabelSize[]) {
      const count = labelsPerSheet(size);
      const places = Array.from({ length: count + 1 }, (_, n) => labelPlace(n, paper, size, 0));
      expect(places.slice(0, count).every((one) => one.sheet === 0 && one.x >= 0 && one.y >= 0 && one.x + one.width <= PAPERS[paper][0] && one.y + one.height <= PAPERS[paper][1])).toBe(true);
      expect(new Set(places.slice(0, count).map((one) => `${one.x} ${one.y}`)).size).toBe(count);
      expect(places[count]).toMatchObject({ sheet: 1, x: places[0]!.x, y: places[0]!.y });
      expect(labelPlace(0, paper, size, 3)).toEqual(places[3]);
      // The code of a retail product fits even in the smallest one.
      expect((places[0]!.width - 12) / (95 + 22)).toBeGreaterThan(THINNEST);
    }
  });
  it("writes several pages, with their pictures as they were and the bars in their place", () => {
    const points = Uint8Array.from({ length: 600 }, (_, n) => n % 256);
    const page = { width: 612, height: 792, picture: { kind: "gray" as const, data: deflateSync(points), width: 20, height: 30 } };
    const file = Buffer.from(writePdf([{ ...page, bars: [[10, 20, 2, 50]] }, page]));
    const text = file.toString("latin1");
    expect(text).toContain("/Kids [3 0 R 6 0 R] /Count 2");
    expect(text).toContain("10.000 722.000 2.000 50.000 re f");
    const table = Number(/startxref\n(\d+)/.exec(text)![1]);
    const places = [...text.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]));
    expect(places.map((place) => Number.parseInt(text.slice(place), 10))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const [, length] of text.matchAll(/FlateDecode \/Length (\d+) >>\nstream\n/g)) expect(Number(length)).toBe(page.picture.data.length);
    const at = text.indexOf("stream\n") + 7;
    expect(new Uint8Array(inflateSync(file.subarray(at, at + page.picture.data.length)))).toEqual(points);
  });
});

describe("variants and combos", () => {
  it("reads what a person writes", () => {
    expect(readValues(" S, M ,, m;XL\nÚnica , unica")).toEqual(["S", "M", "XL", "Única"]);
    expect(crossValues(["S", "M"], ["Rojo", "Azul"]).map((one) => variantName("Camisa", one))).toEqual(["Camisa · S · Rojo", "Camisa · S · Azul", "Camisa · M · Rojo", "Camisa · M · Azul"]);
    expect(crossValues(["S"], [])).toEqual([["S", ""]]);
  });
  it("does not take a product twice or a quantity that is not one", () => {
    expect(areComboItemsValid([{ productId: "a", quantity: 1000 }, { productId: "b", quantity: 500 }])).toBe(true);
    expect(areComboItemsValid([{ productId: "a", quantity: 1000 }, { productId: "a", quantity: 1000 }])).toBe(false);
    for (const quantity of [0, -1, 1.5, Number.NaN]) expect(areComboItemsValid([{ productId: "a", quantity }])).toBe(false);
  });
});
