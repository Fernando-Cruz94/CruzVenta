export const PERIODS = ["today", "yesterday", "week", "month", "last_month", "custom"] as const;
export type Period = (typeof PERIODS)[number];

/** The start of a day of this device. Days out of the month move to the next or the one before. */
const day = (date: Date, move = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + move);
const month = (date: Date, move = 0) => new Date(date.getFullYear(), date.getMonth() + move, 1);

/** What a date field gives. Null when it is empty or not a date. */
export function readDay(text: string): Date | null {
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text)?.map(Number) ?? [];
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  return date.getMonth() === m - 1 ? date : null;
}
export const writeDay = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((value) => String(value).padStart(2, "0")).join("-");

/** The moments that divide a period: one for each day, or for each month when it is long. Null when the dates are not valid. */
export function periodMarks(period: Period, now: Date, from: string, to: string): { marks: string[]; by: "day" | "month" } | null {
  const custom = period === "custom" ? [readDay(from), readDay(to)] : [];
  const [start, end] = period === "custom" ? [custom[0], custom[1] && day(custom[1], 1)]
    : period === "today" ? [day(now), day(now, 1)]
      : period === "yesterday" ? [day(now, -1), day(now)]
        : period === "week" ? [day(now, -6), day(now, 1)]
          : period === "month" ? [month(now), day(now, 1)] : [month(now, -1), month(now)];
  if (!start || !end || start >= end) return null;
  const by = day(start, 31) >= end ? "day" : "month";
  const marks: Date[] = [];
  for (let at = start; at < end; at = by === "day" ? day(at, 1) : month(at, 1)) marks.push(at);
  return { by, marks: [...marks, end].map((mark) => mark.toISOString()) };
}
