import { describe, expect, it } from "vitest";
import { periodMarks, readDay, writeDay, type Period } from "../src/periods.ts";
import { wrap } from "../src/ticket.ts";

const now = new Date(2026, 2, 5, 15, 30);
const at = (period: Period, from = "", to = "") => {
  const found = periodMarks(period, now, from, to);
  return found && [found.by, found.marks.length - 1, writeDay(new Date(found.marks[0]!)), writeDay(new Date(found.marks.at(-1)!))];
};

describe("periods", () => {
  it("start and end at midnight of this device", () => {
    expect(at("today")).toEqual(["day", 1, "2026-03-05", "2026-03-06"]);
    expect(at("yesterday")).toEqual(["day", 1, "2026-03-04", "2026-03-05"]);
    expect(at("week")).toEqual(["day", 7, "2026-02-27", "2026-03-06"]);
    expect(at("month")).toEqual(["day", 5, "2026-03-01", "2026-03-06"]);
    expect(at("last_month")).toEqual(["day", 28, "2026-02-01", "2026-03-01"]);
    expect(periodMarks("today", now, "", "")!.marks[0]).toBe(new Date(2026, 2, 5).toISOString());
  });
  it("divide long times in months and refuse impossible ones", () => {
    expect(at("custom", "2026-01-01", "2026-01-31")).toEqual(["day", 31, "2026-01-01", "2026-02-01"]);
    expect(at("custom", "2026-01-20", "2026-03-10")).toEqual(["month", 3, "2026-01-20", "2026-03-11"]);
    expect(at("custom", "2026-01-02", "2026-01-01")).toBeNull();
    expect(at("custom", "", "2026-01-01")).toBeNull();
    expect(readDay("2026-02-30")).toBeNull();
  });
});

it("keeps every letter of a ticket line that is too long", () => {
  expect(wrap("Café molido de Matagalpa", 11, (text) => text.length)).toEqual(["Café molido", "de", "Matagalpa"]);
  expect(wrap("abcdefghijklmno pq", 6, (text) => text.length)).toEqual(["abcdef", "ghijkl", "mno pq"]);
  expect(wrap("", 6, (text) => text.length)).toEqual([]);
});
