import { expect, it } from "vitest";
import { picturePdf } from "../src/index.ts";

it("writes a PDF whose index points at every object", () => {
  const picture = Uint8Array.from({ length: 1000 }, (_, n) => n % 256);
  const file = Buffer.from(picturePdf(picture, 800, 1600));
  const text = file.toString("latin1");
  const table = Number(/startxref\n(\d+)/.exec(text)![1]);
  expect(text.slice(table, table + 4)).toBe("xref");
  const places = [...text.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]));
  expect(places.map((place) => text.slice(place, place + 7))).toEqual([1, 2, 3, 4, 5].map((n) => `${n} 0 obj`));
  expect(text).toContain("/MediaBox [0 0 226.77 453.54]");
  expect(file.includes(Buffer.from(picture))).toBe(true);
  expect(Buffer.from(picturePdf(picture, 100, 100_000)).toString("latin1")).toContain("/MediaBox [0 0 14.40 14400.00]");
});
