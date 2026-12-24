import { formatScaled, type Minor, type NumberFormat } from "./money.ts";

export interface Currency {
  code: string;
  symbol: string;
  decimals: number;
  /** Common bills, in whole units, for quick cash buttons. */
  bills: readonly number[];
  /** Coins and less common bills, in whole units. They only appear when counting the drawer. */
  coins: readonly number[];
}

const list: Array<[code: string, symbol: string, decimals: number, bills: number[], coins: number[]]> = [
  ["ARS", "$", 2, [1_000, 2_000, 10_000, 20_000], [100, 200, 500]],
  ["BOB", "Bs", 2, [10, 20, 50, 100, 200], [0.1, 0.2, 0.5, 1, 2, 5]],
  ["BRL", "R$", 2, [10, 20, 50, 100, 200], [0.05, 0.1, 0.25, 0.5, 1, 2, 5]],
  ["CLP", "$", 0, [1_000, 2_000, 5_000, 10_000, 20_000], [10, 50, 100, 500]],
  ["COP", "$", 2, [2_000, 5_000, 10_000, 20_000, 50_000, 100_000], [50, 100, 200, 500, 1_000]],
  ["CRC", "₡", 2, [1_000, 2_000, 5_000, 10_000, 20_000], [5, 10, 25, 50, 100, 500]],
  ["DOP", "RD$", 2, [100, 200, 500, 1_000, 2_000], [1, 5, 10, 25, 50]],
  ["EUR", "€", 2, [5, 10, 20, 50, 100], [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 200]],
  ["GTQ", "Q", 2, [10, 20, 50, 100, 200], [0.05, 0.1, 0.25, 0.5, 1, 5]],
  ["HNL", "L", 2, [20, 50, 100, 200, 500], [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10]],
  ["MXN", "$", 2, [20, 50, 100, 200, 500, 1_000], [0.5, 1, 2, 5, 10]],
  ["NIO", "C$", 2, [20, 50, 100, 200, 500, 1_000], [0.1, 0.25, 0.5, 1, 5, 10]],
  ["PAB", "B/.", 2, [1, 5, 10, 20, 50, 100], [0.01, 0.05, 0.1, 0.25, 0.5]],
  ["PEN", "S/", 2, [10, 20, 50, 100, 200], [0.1, 0.2, 0.5, 1, 2, 5]],
  ["PYG", "₲", 0, [5_000, 10_000, 20_000, 50_000, 100_000], [50, 100, 500, 1_000, 2_000]],
  ["USD", "US$", 2, [1, 5, 10, 20, 50, 100], [0.01, 0.05, 0.1, 0.25, 0.5]],
  ["UYU", "$U", 2, [100, 200, 500, 1_000, 2_000], [1, 2, 5, 10, 20, 50]],
  ["VES", "Bs.", 2, [10, 20, 50, 100, 200, 500], [0.5, 1, 5]],
];

export const CURRENCIES: readonly Currency[] = list.map(([code, symbol, decimals, bills, coins]) => ({ code, symbol, decimals, bills, coins }));

export function findCurrency(code: string): Currency | undefined {
  return CURRENCIES.find((c) => c.code === code);
}

export function getCurrency(code: string): Currency {
  const currency = findCurrency(code);
  if (!currency) throw new RangeError(`Unknown currency: ${code}`);
  return currency;
}

/** Uses the code instead of the symbol when both currencies would look the same. */
export function formatMoney(amount: Minor, code: string, format: NumberFormat, otherCode?: string | null): string {
  const currency = getCurrency(code);
  const clash = otherCode && otherCode !== code && getCurrency(otherCode).symbol === currency.symbol;
  const number = formatScaled(Math.abs(amount), currency.decimals, format);
  return `${amount < 0 ? "-" : ""}${clash ? currency.code : currency.symbol} ${number}`;
}
