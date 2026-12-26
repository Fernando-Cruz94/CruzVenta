import { unzip, zip, ZipError, type Bytes } from "./zip.ts";

/** An exact number: an integer with implied decimals. `money` always shows them. */
export interface Amount {
  value: number;
  decimals: number;
  money?: boolean;
}
/** A moment, shown in the time of this device. */
export interface Moment {
  at: string;
}
export type Cell = string | Amount | Moment | null;
export interface Sheet {
  name: string;
  /** `text` keeps what is typed as it is, like the zeros a code starts with. */
  columns: ReadonlyArray<{ title: string; width: number; text?: boolean }>;
  rows: ReadonlyArray<readonly Cell[]>;
}

/** Rows a sheet can have, with its titles. */
const MAX_SHEET_ROWS = 1_048_576;
const MAX_TEXT = 32_767;
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const LINKS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";

const MARKS: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
/** Letters no XML accepts are left out, and what looks like one of Excel's own codes is kept as it was written. */
const escape = (text: string) => text.slice(0, MAX_TEXT).replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
  .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_").replace(/[&<>"]/g, (mark) => MARKS[mark]!);

function columnName(n: number): string {
  let name = "";
  for (let left = n + 1; left > 0; left = Math.floor((left - 1) / 26)) name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  return name;
}

/** Days since the end of 1899, which is how a spreadsheet keeps a moment. It has no time zone. */
function serial(iso: string): number {
  const at = new Date(iso);
  return (Date.UTC(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

function plain({ value, decimals }: Amount): string {
  const digits = String(Math.abs(value)).padStart(decimals + 1, "0");
  const cut = digits.length - decimals;
  return `${value < 0 ? "-" : ""}${digits.slice(0, cut)}${decimals ? `.${digits.slice(cut)}` : ""}`;
}

// The order of the formats in the styles below.
const STYLE = { title: 1, text: 2, moment: 3, whole: 4, cents: 5 };
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>${
  [49, 164, 3, 4].map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join("")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function writeCell(cell: Cell, place: string, style?: number): string {
  if (cell === null || cell === "") return "";
  const as = (id: number | undefined) => (id === undefined ? "" : ` s="${id}"`);
  // A text is always a text, also when it looks like a formula.
  if (typeof cell === "string") return `<c r="${place}"${as(style)} t="inlineStr"><is><t xml:space="preserve">${escape(cell)}</t></is></c>`;
  if ("at" in cell) return `<c r="${place}"${as(STYLE.moment)}><v>${serial(cell.at)}</v></c>`;
  return `<c r="${place}"${as(!cell.money ? undefined : cell.decimals ? STYLE.cents : STYLE.whole)}><v>${plain(cell)}</v></c>`;
}

/** Names a sheet can have: short, and without the marks Excel keeps for itself. */
const sheetName = (name: string) => name.replace(/[[\]:*?/\\']/g, " ").trim().slice(0, 31);

/** An Excel file with a sheet for each table, with its titles always in sight and ready to filter. */
export async function writeSpreadsheet(sheets: readonly Sheet[]): Promise<Bytes> {
  if (sheets.some((sheet) => sheet.rows.length >= MAX_SHEET_ROWS)) throw new SpreadsheetError("too_big");
  const text = new TextEncoder();
  const file = (name: string, content: string) => ({ name, data: text.encode(content) as Bytes });
  const link = (id: number, type: string, target: string) => `<Relationship Id="rId${id}" Type="${LINKS}/${type}" Target="${target}"/>`;
  const links = (content: string) => `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${content}</Relationships>`;
  const sheetXml = ({ columns, rows }: Sheet) => {
    const names = columns.map((_, n) => columnName(n));
    const styles = columns.map((column) => (column.text ? STYLE.text : undefined));
    const lines = rows.map((row, n) => `<row r="${n + 2}">${row.map((cell, c) => writeCell(cell, `${names[c]}${n + 2}`, styles[c])).join("")}</row>`);
    return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${
      columns.map((column, n) => `<col min="${n + 1}" max="${n + 1}" width="${column.width}"${column.text ? ` style="${STYLE.text}"` : ""} customWidth="1"/>`).join("")}</cols><sheetData><row r="1">${
      columns.map((column, n) => writeCell(column.title, `${names[n]}1`, STYLE.title)).join("")}</row>${lines.join("")}</sheetData><autoFilter ref="A1:${names.at(-1)}${rows.length + 1}"/></worksheet>`;
  };
  return zip([
    file("[Content_Types].xml", `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${
      sheets.map((_, n) => `<Override PartName="/xl/worksheets/sheet${n + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    file("_rels/.rels", links(link(1, "officeDocument", "xl/workbook.xml"))),
    file("xl/workbook.xml", `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${LINKS}"><sheets>${
      sheets.map((sheet, n) => `<sheet name="${escape(sheetName(sheet.name))}" sheetId="${n + 1}" r:id="rId${n + 1}"/>`).join("")}</sheets></workbook>`),
    file("xl/_rels/workbook.xml.rels", links(sheets.map((_, n) => link(n + 1, "worksheet", `worksheets/sheet${n + 1}.xml`)).join("") + link(sheets.length + 1, "styles", "styles.xml"))),
    file("xl/styles.xml", STYLES),
    ...sheets.map((sheet, n) => file(`xl/worksheets/sheet${n + 1}.xml`, sheetXml(sheet))),
  ]);
}

/** What a cell of somebody else's file has. A number comes as it was saved, before any rounding. */
export type ReadCell = { kind: "text" | "number" | "error"; text: string } | null;
export interface ReadRow {
  /** Its number in the file, to be able to point at it. */
  number: number;
  cells: ReadCell[];
}

export class SpreadsheetError extends Error {
  /** `old` is the format from before 2007, which is also how a file with a password looks. */
  readonly reason: "not_excel" | "old" | "damaged" | "too_big";
  constructor(reason: SpreadsheetError["reason"]) {
    super(`Cannot read the spreadsheet: ${reason}`);
    this.reason = reason;
  }
}

export const MAX_FILE = 20 * 1024 * 1024;
const MAX_CONTENT = 120 * 1024 * 1024;
const MAX_COLUMNS = 100;
const MAX_SHEETS = 20;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const letter = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "");
const unescape = (text: string) => text
  .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex?: string, digits?: string, name?: string) =>
    (hex ? letter(parseInt(hex, 16)) : digits ? letter(Number(digits)) : NAMED[name!.toLowerCase()]!))
  .replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
const attribute = (tag: string, name: string) => {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return found ? unescape(found[1] ?? found[2]!) : null;
};
// Some programs write a prefix before the name of each tag.
const tags = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}\\b([^>]*)>`, "g"))].map((match) => match[1]!);
/** All the text of a piece, without the reading help of Japanese. */
const textIn = (xml: string) => [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "").matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?t>/g)].map((match) => unescape(match[1]!)).join("");

function readRows(xml: string, shared: readonly string[]): ReadRow[] {
  const rows: ReadRow[] = [];
  let next = 1;
  for (const [, tag, content] of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const number = Number(attribute(tag!, "r")) || next;
    next = number + 1;
    const cells: ReadCell[] = [];
    let column = 0;
    for (const [, about, inside] of (content ?? "").matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const place = /^[A-Z]+/.exec(attribute(about!, "r") ?? "")?.[0];
      if (place) column = [...place].reduce((sum, one) => sum * 26 + one.charCodeAt(0) - 64, 0) - 1;
      const at = column++;
      if (at >= MAX_COLUMNS || !inside) continue;
      const type = attribute(about!, "t") ?? "n";
      const value = /<(?:\w+:)?v(?:\s[^>]*)?>([^<]*)</.exec(inside)?.[1];
      const text = type === "inlineStr" ? textIn(inside) : value === undefined ? "" : type === "s" ? shared[Number(value)] ?? "" : unescape(value);
      if (text.trim()) cells[at] = { kind: type === "n" ? "number" : type === "e" ? "error" : "text", text };
    }
    if (cells.length) rows.push({ number, cells: Array.from(cells, (cell) => cell ?? null) });
  }
  return rows;
}

/** Reads the sheets a person can see, one by one, until `use` finds what it needs. */
export async function readSpreadsheet<T>(data: Bytes, use: (rows: ReadRow[]) => T | null): Promise<T | null> {
  if (data.length > MAX_FILE) throw new SpreadsheetError("too_big");
  if (data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0) throw new SpreadsheetError("old");
  if (data[0] !== 0x50 || data[1] !== 0x4b) throw new SpreadsheetError("not_excel");
  try {
    const open = unzip(data, MAX_CONTENT);
    const read = async (name: string) => {
      const found = await open(name);
      return found && new TextDecoder().decode(found).replace(/<!--[\s\S]*?-->/g, "");
    };
    const target = (path: string, folder: string) => (path.startsWith("/") ? path.slice(1) : folder + path);
    const linksOf = (xml: string | null) => tags(xml ?? "", "Relationship").map((tag) => ({ id: attribute(tag, "Id"), type: attribute(tag, "Type") ?? "", target: attribute(tag, "Target") ?? "" }));
    const book = target(linksOf(await read("_rels/.rels")).find((one) => one.type.endsWith("/officeDocument"))?.target ?? "xl/workbook.xml", "");
    const xml = await read(book);
    if (!xml || !/<(?:\w+:)?sheets\b/.test(xml)) throw new SpreadsheetError("not_excel");
    const folder = book.slice(0, book.lastIndexOf("/") + 1);
    const links = linksOf(await read(`${folder}_rels/${book.slice(folder.length)}.rels`));
    const texts = links.find((one) => one.type.endsWith("/sharedStrings"));
    const shared = texts ? [...((await read(target(texts.target, folder))) ?? "").matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((match) => textIn(match[1] ?? "")) : [];
    for (const sheet of tags(xml, "sheet").slice(0, MAX_SHEETS)) {
      if ((attribute(sheet, "state") ?? "visible") !== "visible") continue;
      const id = attribute(sheet, "\\w+:id");
      const place = links.find((one) => one.id === id && one.type.endsWith("/worksheet"));
      const content = place && (await read(target(place.target, folder)));
      const found = content ? use(readRows(content, shared)) : null;
      if (found !== null) return found;
    }
    return null;
  } catch (error) {
    if (error instanceof ZipError) throw new SpreadsheetError(error.reason === "locked" ? "old" : error.reason);
    throw error;
  }
}
