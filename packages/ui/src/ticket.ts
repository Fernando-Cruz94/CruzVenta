import { formatMoney, formatScaled, getCurrency, picturePdf, RATE_DECIMALS, type Business } from "@cruzventa/core";
import type { OrderDetail, SaleDetail } from "@cruzventa/db";
import type { Translate } from "./i18n/index.ts";
import type { SharedFile } from "./platform.ts";

/** A line of the ticket: a text, something with its amount, or a line across. */
export type TicketRow =
  | { kind: "text"; text: string; big?: boolean; bold?: boolean; center?: boolean }
  | { kind: "pair"; left: string; right: string; bold?: boolean }
  | { kind: "rule" }
  | { kind: "logo"; image: HTMLImageElement };

/** What the customer takes. It says what was charged, and that it is not a tax invoice. */
export function ticketRows(sale: SaleDetail, business: Business, t: Translate, dateTime: (iso: string) => string, logo: HTMLImageElement | null = null): TicketRow[] {
  const format = business.numberFormat;
  const money = (amount: number, code = sale.baseCurrency) => formatMoney(amount, code, format, code === sale.baseCurrency ? sale.secondCurrency : sale.baseCurrency);
  const center = (text: string, more: { big?: boolean; bold?: boolean } = {}): TicketRow[] => (text ? [{ kind: "text", text, center: true, ...more }] : []);
  const pair = (left: string, right: string, bold = false): TicketRow => ({ kind: "pair", left, right, bold });
  const rule: TicketRow = { kind: "rule" };
  const usesSecond = sale.payments.some((payment) => payment.currency !== sale.baseCurrency);
  return [
    ...(logo ? [{ kind: "logo" as const, image: logo }] : []), ...center(business.name, { big: true, bold: true }), ...center(business.phone), ...center(business.address),
    rule,
    { kind: "text", text: t("ticket_title"), bold: true },
    pair(t("sale_number", { number: sale.number }), dateTime(sale.createdAt)),
    ...(sale.by ? [{ kind: "text" as const, text: t("ticket_served", { name: sale.by }) }] : []),
    ...(sale.customer ? [{ kind: "text" as const, text: t("ticket_customer", { name: sale.customer.name }) }] : []),
    ...(sale.cancelled ? center(t("ticket_cancelled"), { big: true, bold: true }) : []),
    rule,
    ...sale.lines.flatMap((line): TicketRow[] => [
      { kind: "text", text: line.presentationName ? `${line.name} · ${line.presentationName}` : line.name },
      pair(`${formatScaled(line.quantity, 3, format, { minDecimals: 0 })} × ${money(line.price)}`, money(line.total + line.discount)),
      ...sale.promotions.filter((one) => one.lineId === line.id).map((one) => pair(one.name, money(-one.amount))),
    ]),
    rule,
    ...sale.promotions.filter((one) => one.lineId === null).map((one) => pair(one.name, money(-one.amount))),
    ...(sale.discount > sale.promoted + sale.pointsOff ? [pair(t("discount"), money(sale.promoted + sale.pointsOff - sale.discount))] : []),
    ...(sale.points > 0 ? [pair(t("points_used", { points: sale.points }), money(-sale.pointsOff))] : []),
    pair(t("total"), money(sale.total), true),
    ...(sale.tax > 0 ? [pair(t("sale_tax"), money(sale.tax))] : []),
    ...(sale.rounding !== 0 ? [pair(t("rounding"), money(sale.rounding))] : []),
    ...sale.payments.map((payment) => pair(`${payment.advance ? `${t("advance")} · ` : ""}${t(payment.kind === "change" ? "change" : `method_${payment.method}`)}`, money(payment.amount, payment.currency))),
    ...(usesSecond ? [pair(t("exchange_rate"), `${getCurrency(sale.baseCurrency).symbol} ${formatScaled(sale.exchangeRate!, RATE_DECIMALS, format, { minDecimals: 2 })}`)] : []),
    ...(sale.earned > 0 && !sale.cancelled ? [pair(t("points_earned"), String(sale.earned))] : []),
    ...(sale.refunded > 0 ? [rule, pair(t("ticket_returned"), money(-sale.refunded), true)] : []),
    rule,
    ...center(business.ticketMessage), ...center(t("ticket_not_invoice")),
  ];
}

/** What the customer takes for a quote, an order or a layaway: what was agreed and what is missing. The note is only for the shop. */
export function orderRows(order: OrderDetail, business: Business, t: Translate, dates: { dateTime(iso: string): string; until: string }, logo: HTMLImageElement | null = null): TicketRow[] {
  const format = business.numberFormat;
  const money = (amount: number, code = order.baseCurrency) => formatMoney(amount, code, format, code === business.baseCurrency ? business.secondCurrency : business.baseCurrency);
  const text = (value: string, more: { big?: boolean; bold?: boolean; center?: boolean } = {}): TicketRow[] => (value ? [{ kind: "text", text: value, ...more }] : []);
  const pair = (left: string, right: string, bold = false): TicketRow => ({ kind: "pair", left, right, bold });
  const rule: TicketRow = { kind: "rule" };
  const live = order.payments.filter((one) => !one.returnedAt);
  const byHand = order.discount - order.promoted;
  return [
    ...(logo ? [{ kind: "logo" as const, image: logo }] : []), ...text(business.name, { big: true, bold: true, center: true }), ...text(business.phone, { center: true }), ...text(business.address, { center: true }),
    rule,
    ...text(t(`order_name_${order.kind}`, { number: order.number }), { bold: true }), ...text(dates.dateTime(order.createdAt)),
    ...text(order.customer ? t("ticket_customer", { name: order.customer.name }) : ""), ...text(dates.until, { bold: true }), ...text(order.place ? `${t("order_place")}: ${order.place}` : ""),
    rule,
    ...order.lines.flatMap((line): TicketRow[] => [
      { kind: "text", text: line.presentationName ? `${line.name} · ${line.presentationName}` : line.name },
      pair(`${formatScaled(line.quantity, 3, format, { minDecimals: 0 })} × ${money(line.price)}`, money(line.total + line.discount)),
      ...(line.promotion ? [pair(line.promotion.name, money(-line.promotion.amount))] : []),
    ]),
    rule,
    ...(order.promotion ? [pair(order.promotion.name, money(-order.promotion.amount))] : []),
    ...(byHand > 0 ? [pair(t("discount"), money(-byHand))] : []),
    pair(t("total"), money(order.total), true),
    ...(order.tax > 0 ? [pair(t("sale_tax"), money(order.tax))] : []),
    ...live.map((one) => pair(`${t("advance")} · ${t(`method_${one.method}`)} · ${dates.dateTime(one.createdAt)}`, money(one.amount, one.currency))),
    ...(order.kind === "quote" ? [] : [order.left ? pair(t("order_left"), money(order.left), true) : { kind: "text" as const, text: t("order_paid_all"), bold: true }]),
    rule,
    ...text(order.kind === "quote" ? t("order_paper_quote") : t("order_paper_kept"), { center: true }), ...text(t("ticket_not_invoice"), { center: true }),
  ];
}

export const ticketText = (rows: readonly TicketRow[]): string =>
  rows.flatMap((row) => (row.kind === "text" ? [row.text] : row.kind === "pair" ? [`${row.left}: ${row.right}`] : [])).join(". ");

const WIDTH = 384;
const MARGIN = 20;
const GAP = 12;
const LOGO_HEIGHT = 110;

/** Ready to be drawn. A logo that cannot be read never leaves a sale without its ticket. */
export async function loadLogo(data: string | null): Promise<HTMLImageElement | null> {
  if (!data) return null;
  const image = new Image();
  image.src = data;
  try {
    await image.decode();
    return image;
  } catch (error) {
    console.warn(error);
    return null;
  }
}
/** Canvas sides longer than this fail on some devices. */
const LONGEST = 16_000;

/** Splits a text in lines that fit, also when a single word is too long. */
export function wrap(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (measure(longer) <= width) {
      line = longer;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const letter of word) {
      if (line && measure(line + letter) > width) {
        lines.push(line);
        line = "";
      }
      line += letter;
    }
  }
  return line ? [...lines, line] : lines;
}

/** Draws the ticket, always dark on white: it is paper, whatever the theme. */
export function drawTicket(rows: readonly TicketRow[]): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available");
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font");
  const paint: Array<() => void> = [];
  let y = MARGIN;
  for (const row of rows) {
    if (row.kind === "rule") {
      const at = y + GAP / 2;
      paint.push(() => context.fillRect(MARGIN, at, WIDTH - 2 * MARGIN, 1));
      y += GAP + 1;
      continue;
    }
    if (row.kind === "logo") {
      const { naturalWidth, naturalHeight } = row.image;
      const scale = Math.min((WIDTH - 2 * MARGIN) / naturalWidth, LOGO_HEIGHT / naturalHeight);
      const [width, height, at] = [naturalWidth * scale, naturalHeight * scale, y];
      paint.push(() => context.drawImage(row.image, (WIDTH - width) / 2, at, width, height));
      y += height + GAP;
      continue;
    }
    const size = row.kind === "text" && row.big ? 21 : row.kind === "pair" && row.bold ? 19 : 15;
    const height = Math.round(size * 1.4);
    const font = `${row.bold ? 700 : 400} ${size}px ${family}`;
    context.font = font;
    const measure = (text: string) => context.measureText(text).width;
    const write = (text: string, x: number, at: number, align: CanvasTextAlign) => paint.push(() => {
      context.font = font;
      context.textAlign = align;
      context.fillText(text, x, at);
    });
    const right = row.kind === "pair" ? measure(row.right) : 0;
    const space = WIDTH - 2 * MARGIN - (right ? right + GAP : 0);
    // An amount that leaves no room for its name goes below it.
    const isTight = right > 0 && space < 90;
    const isCenter = row.kind === "text" && row.center;
    for (const [n, line] of wrap(row.kind === "text" ? row.text : row.left, isTight ? WIDTH - 2 * MARGIN : space, measure).entries()) {
      write(line, isCenter ? WIDTH / 2 : MARGIN, y, isCenter ? "center" : "left");
      if (n === 0 && row.kind === "pair" && !isTight) write(row.right, WIDTH - MARGIN, y, "right");
      y += height;
    }
    if (row.kind === "pair" && isTight) {
      write(row.right, WIDTH - MARGIN, y, "right");
      y += height;
    }
  }
  const height = y + MARGIN;
  const scale = Math.min(2.5, LONGEST / height);
  canvas.width = Math.round(WIDTH * scale);
  canvas.height = Math.round(height * scale);
  context.scale(scale, scale);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, WIDTH, height);
  context.fillStyle = "#111111";
  context.textBaseline = "top";
  for (const one of paint) one();
  return canvas;
}

async function bytesOf(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Uint8Array<ArrayBuffer>> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob || blob.type !== type) throw new Error("The ticket could not be converted");
  return new Uint8Array(await blob.arrayBuffer());
}
export const ticketImage = async (canvas: HTMLCanvasElement, name: string): Promise<SharedFile> =>
  ({ name: `${name}.png`, type: "image/png", data: await bytesOf(canvas, "image/png") });
export const ticketPdf = async (canvas: HTMLCanvasElement, name: string): Promise<SharedFile> =>
  ({ name: `${name}.pdf`, type: "application/pdf", data: picturePdf(await bytesOf(canvas, "image/jpeg", 0.92), canvas.width, canvas.height) });
