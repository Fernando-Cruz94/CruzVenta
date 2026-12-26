import {
  barcode, LABEL_SIZES, labelPlace, PAPERS, THINNEST, writePdf, type LabelSize, type Paper, type PdfPage,
} from "@cruzventa/core";
import type { SharedFile } from "./platform.ts";
import { wrap } from "./ticket.ts";

// Everything is measured in points, 72 in an inch, and always dark on white: it is paper, whatever the theme.

const INK = "#111111";
const GRAY = "#5b6270";
type Bar = readonly [number, number, number, number];

function newPage([width, height]: readonly [number, number], dots: number) {
  const canvas = document.createElement("canvas");
  const scale = dots / 72;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available");
  context.scale(canvas.width / width, canvas.height / height);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.textBaseline = "top";
  return { canvas, context };
}
const family = () => getComputedStyle(document.documentElement).getPropertyValue("--font");

interface TextStyle {
  size: number;
  bold?: boolean;
  color?: string;
  align?: CanvasTextAlign;
  /** How many lines at most. What does not fit ends with "…". */
  lines?: number;
}
/** Writes inside a width and says where it ended. */
function write(context: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, { size, bold = false, color = INK, align = "left", lines = 1 }: TextStyle): number {
  context.font = `${bold ? 700 : 400} ${size}px ${family()}`;
  context.fillStyle = color;
  context.textAlign = align;
  const measure = (part: string) => context.measureText(part).width;
  const all = wrap(text, width, measure);
  const shown = all.slice(0, lines);
  if (all.length > lines) {
    let last = shown[lines - 1]!;
    while (last && measure(`${last}…`) > width) last = last.slice(0, -1);
    shown[lines - 1] = `${last.trimEnd()}…`;
  }
  const at = align === "center" ? x + width / 2 : align === "right" ? x + width : x;
  for (const [n, line] of shown.entries()) context.fillText(line, at, y + n * size * 1.25);
  return y + shown.length * size * 1.25;
}

export interface Label {
  name: string;
  code: string | null;
  /** Empty to leave it out. */
  price: string;
}
export interface LabelOptions {
  paper: Paper;
  size: LabelSize;
  /** The first free place of a sheet that was already used, from zero. */
  start: number;
  /** Lines to cut along. */
  lines: boolean;
}
const LABEL_TEXT: Record<LabelSize, { name: number; lines: number; price: number; code: number; bars: number }> = {
  big: { name: 13, lines: 2, price: 24, code: 10, bars: 54 }, medium: { name: 9, lines: 2, price: 13, code: 8, bars: 30 }, small: { name: 7, lines: 1, price: 9, code: 6.5, bars: 22 },
};
const LABEL_PAD = 6;

/** Whether that code can be read by a scanner from a label of that size. */
export function fitsLabel(code: string, { paper, size }: Pick<LabelOptions, "paper" | "size">): boolean {
  const bars = barcode(code);
  return bars !== null && moduleWidth(bars, labelPlace(0, paper, size).width) >= THINNEST;
}
const moduleWidth = ({ modules, quiet }: { modules: string; quiet: number }, width: number) => Math.min(1.2, (width - LABEL_PAD) / (modules.length + 2 * quiet));

/** The bars go apart from the picture, so they stay sharp in the PDF. */
function drawLabels(labels: readonly Label[], options: LabelOptions, sheet: number, dots: number) {
  const { paper, size, start, lines } = options;
  const { canvas, context } = newPage(PAPERS[paper], dots);
  const bars: Bar[] = [];
  const style = LABEL_TEXT[size];
  const per = LABEL_SIZES[size][0] * LABEL_SIZES[size][1];
  for (let n = Math.max(0, sheet * per - start); n < labels.length; n++) {
    const place = labelPlace(n, paper, size, start);
    if (place.sheet > sheet) break;
    const { name, code, price } = labels[n]!;
    const [x, width, bottom] = [place.x + LABEL_PAD, place.width - 2 * LABEL_PAD, place.y + place.height - LABEL_PAD];
    if (lines) {
      context.strokeStyle = "#b8bdc7";
      context.lineWidth = 0.5;
      context.strokeRect(place.x, place.y, place.width, place.height);
    }
    let y = write(context, name, x, place.y + LABEL_PAD, width, { size: style.name, bold: true, align: "center", lines: style.lines });
    if (price) y = write(context, price, x, y, width, { size: style.price, bold: true, align: "center" });
    if (!code) continue;
    const textTop = bottom - style.code * 1.1;
    write(context, code, x, textTop, width, { size: style.code, align: "center" });
    const drawn = barcode(code);
    const module = drawn && moduleWidth(drawn, place.width);
    if (!drawn || !module || module < THINNEST) continue;
    const height = Math.min(style.bars, textTop - y - 4);
    let at = place.x + (place.width - module * drawn.modules.length) / 2;
    for (const [run] of drawn.modules.matchAll(/1+|0+/g)) {
      if (run[0] === "1") bars.push([at, textTop - 2 - height, module * run.length, height]);
      at += module * run.length;
    }
  }
  return { canvas, context, bars };
}
export const sheetsOf = (count: number, { size, start }: Pick<LabelOptions, "size" | "start">): number => Math.ceil((count + start) / (LABEL_SIZES[size][0] * LABEL_SIZES[size][1]));

export function labelsPreview(labels: readonly Label[], options: LabelOptions): string {
  const { canvas, context, bars } = drawLabels(labels, options, 0, 150);
  context.fillStyle = "#000000";
  for (const bar of bars) context.fillRect(...bar);
  return canvas.toDataURL("image/png");
}

export async function labelsPdf(labels: readonly Label[], options: LabelOptions): Promise<Uint8Array<ArrayBuffer>> {
  const pages: PdfPage[] = [];
  const [width, height] = PAPERS[options.paper];
  for (let sheet = 0; sheet < sheetsOf(labels.length, options); sheet++) {
    const { canvas, context, bars } = drawLabels(labels, options, sheet, 300);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const gray = new Uint8Array(canvas.width * canvas.height);
    for (let n = 0; n < gray.length; n++) gray[n] = data[n * 4]!;
    const packed = new Response(new Blob([gray]).stream().pipeThrough(new CompressionStream("deflate")));
    pages.push({ width, height, bars, picture: { kind: "gray", data: new Uint8Array(await packed.arrayBuffer()), width: canvas.width, height: canvas.height } });
  }
  return writePdf(pages);
}

export interface CatalogItem {
  category: string;
  name: string;
  /** Sizes, boxes or what a combo has. */
  detail: string;
  /** Empty to leave it out. */
  price: string;
  photo: string | null;
}
export interface CatalogHead {
  logo: HTMLImageElement | null;
  name: string;
  lines: string[];
  /** "Page 1 of 3". */
  page(page: number, pages: number): string;
}

const [MARGIN, ACROSS, GAP, CARD, TITLE, FOOT] = [36, 3, 12, 158, 30, 22];
const PHOTO = 90;
type Piece = { kind: "title"; text: string; y: number } | { kind: "card"; item: CatalogItem; x: number; y: number };

/** Puts everything in its page before drawing, to know how many there are. */
function layCatalog(items: readonly CatalogItem[], head: number): Piece[][] {
  const [width, height] = PAPERS.letter;
  const [wide, bottom] = [(width - 2 * MARGIN - (ACROSS - 1) * GAP) / ACROSS, height - MARGIN - FOOT];
  const pages: Piece[][] = [[]];
  let y = MARGIN + head;
  let column = 0;
  let category: string | null = null;
  const newSheet = () => { pages.push([]); y = MARGIN; column = 0; };
  for (const item of items) {
    if (item.category !== category) {
      if (column) { y += CARD + GAP; column = 0; }
      if (y + TITLE + CARD > bottom) newSheet();
      if (item.category) { pages.at(-1)!.push({ kind: "title", text: item.category, y }); y += TITLE; }
      category = item.category;
    } else if (!column && y + CARD > bottom) newSheet();
    pages.at(-1)!.push({ kind: "card", item, x: MARGIN + column * (wide + GAP), y });
    if (++column === ACROSS) { column = 0; y += CARD + GAP; }
  }
  return pages;
}

const HEAD = 84;
async function drawCatalog(pieces: readonly Piece[], head: CatalogHead, page: number, pages: number): Promise<HTMLCanvasElement> {
  const [width, height] = PAPERS.letter;
  const { canvas, context } = newPage(PAPERS.letter, 150);
  const inside = width - 2 * MARGIN;
  if (page === 0) {
    let left = MARGIN;
    if (head.logo) {
      const { naturalWidth, naturalHeight } = head.logo;
      const scale = Math.min(150 / naturalWidth, 60 / naturalHeight);
      context.drawImage(head.logo, MARGIN, MARGIN, naturalWidth * scale, naturalHeight * scale);
      left += naturalWidth * scale + 14;
    }
    let y = write(context, head.name, left, MARGIN + 2, width - MARGIN - left, { size: 22, bold: true });
    for (const line of head.lines) y = write(context, line, left, y + 1, width - MARGIN - left, { size: 11, color: GRAY });
    context.fillStyle = INK;
    context.fillRect(MARGIN, MARGIN + HEAD - 18, inside, 1);
  }
  const wide = (inside - (ACROSS - 1) * GAP) / ACROSS;
  for (const piece of pieces) {
    if (piece.kind === "title") {
      write(context, piece.text, MARGIN, piece.y + 4, inside, { size: 15, bold: true });
      continue;
    }
    const { x, y, item } = piece;
    context.save();
    context.beginPath();
    context.roundRect(x, y, wide, CARD, 8);
    context.clip();
    context.fillStyle = "#f0f2f5";
    context.fillRect(x, y, wide, PHOTO);
    if (item.photo) {
      const image = new Image();
      image.src = item.photo;
      // A photo that cannot be read leaves its place empty.
      if (await image.decode().then(() => true, () => false)) {
        const scale = Math.max(wide / image.naturalWidth, PHOTO / image.naturalHeight);
        const [w, h] = [wide / scale, PHOTO / scale];
        context.drawImage(image, (image.naturalWidth - w) / 2, (image.naturalHeight - h) / 2, w, h, x, y, wide, PHOTO);
      }
    } else write(context, [...item.name.trim()][0]?.toUpperCase() ?? "", x, y + 25, wide, { size: 34, bold: true, align: "center", color: "#9aa1ad" });
    context.restore();
    context.strokeStyle = "#cfd4dc";
    context.lineWidth = 0.75;
    context.beginPath();
    context.roundRect(x, y, wide, CARD, 8);
    context.stroke();
    const [at, room] = [x + 8, wide - 16];
    const after = write(context, item.name, at, y + PHOTO + 6, room, { size: 10, bold: true, lines: 2 });
    if (item.detail) write(context, item.detail, at, after, room, { size: 8, color: GRAY, lines: after > y + PHOTO + 20 ? 1 : 2 });
    if (item.price) write(context, item.price, at, y + CARD - 21, room, { size: 13, bold: true });
  }
  write(context, head.page(page + 1, pages), MARGIN, height - MARGIN - 8, inside, { size: 9, color: GRAY, align: "center" });
  return canvas;
}

export async function catalogPreview(items: readonly CatalogItem[], head: CatalogHead): Promise<{ url: string; pages: number }> {
  const pages = layCatalog(items, HEAD);
  return { url: (await drawCatalog(pages[0]!, head, 0, pages.length)).toDataURL("image/jpeg", 0.85), pages: pages.length };
}
export async function catalogPdf(items: readonly CatalogItem[], head: CatalogHead, onProgress: (share: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const pages = layCatalog(items, HEAD);
  const [width, height] = PAPERS.letter;
  const done: PdfPage[] = [];
  for (const [n, pieces] of pages.entries()) {
    const canvas = await drawCatalog(pieces, head, n, pages.length);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.type !== "image/jpeg") throw new Error("The page could not be converted");
    done.push({ width, height, picture: { kind: "jpeg", data: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height } });
    onProgress((n + 1) / pages.length);
  }
  return writePdf(done);
}
export const pdfFile = (name: string, data: Uint8Array<ArrayBuffer>): SharedFile => ({ name: `${name}.pdf`, type: "application/pdf", data });
