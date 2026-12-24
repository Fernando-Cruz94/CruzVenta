import { formatScaled, type Minor, type NumberFormat } from "./money.ts";

export interface Currency {
  code: string;
  symbol: string;
  decimals: number;
}

const list: Array<[code: string, symbol: string, decimals: number]> = [
  ["ARS", "$", 2], ["BOB", "Bs", 2], ["BRL", "R$", 2], ["CLP", "$", 0], ["COP", "$", 2],
  ["CRC", "₡", 2], ["DOP", "RD$", 2], ["EUR", "€", 2], ["GTQ", "Q", 2], ["HNL", "L", 2],
  ["MXN", "$", 2], ["NIO", "C$", 2], ["PAB", "B/.", 2], ["PEN", "S/", 2], ["PYG", "₲", 0],
  ["USD", "US$", 2], ["UYU", "$U", 2], ["VES", "Bs.", 2],
];

export const CURRENCIES: readonly Currency[] = list.map(([code, symbol, decimals]) => ({ code, symbol, decimals }));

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
