/** The width of a ticket roll, 80 millimetres, and the longest page every reader opens, in points. */
const ROLL = 226.77;
const LONGEST = 14_400;

export interface PdfPicture {
  /** "gray" is one byte for each point, from white to black, already compressed with zlib. It loses nothing. */
  kind: "jpeg" | "gray";
  data: Uint8Array;
  width: number;
  height: number;
}
/** Everything in points, measured from the top left corner. */
export interface PdfPage {
  width: number;
  height: number;
  /** Covers the whole page. */
  picture: PdfPicture;
  /** Black rectangles over it, sharp at any size: x, y, width and height. */
  bars?: ReadonlyArray<readonly [number, number, number, number]>;
}

/** A PDF with a picture on each page. A picture keeps any letter or symbol as it was seen. */
export function writePdf(pages: readonly PdfPage[]): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder();
  const first = 3;
  const objects: Array<Array<string | Uint8Array>> = [
    ["<< /Type /Catalog /Pages 2 0 R >>"],
    [`<< /Type /Pages /Kids [${pages.map((_, n) => `${first + n * 3} 0 R`).join(" ")}] /Count ${pages.length} >>`],
    ...pages.flatMap(({ width, height, picture, bars = [] }, n) => {
      const id = first + n * 3;
      const [w, h] = [width.toFixed(2), height.toFixed(2)];
      const content = [`q ${w} 0 0 ${h} 0 0 cm /P Do Q`, ...(bars.length ? [`0 g ${bars.map(([x, y, wide, high]) => `${x.toFixed(3)} ${(height - y - high).toFixed(3)} ${wide.toFixed(3)} ${high.toFixed(3)} re`).join(" ")} f`] : [])].join("\n");
      const format = picture.kind === "jpeg" ? "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode" : "/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode";
      return [
        [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`],
        [`<< /Type /XObject /Subtype /Image /Width ${picture.width} /Height ${picture.height} ${format} /Length ${picture.data.length} >>\nstream\n`, picture.data, "\nendstream"],
        [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`],
      ];
    }),
  ];
  const pieces: Uint8Array[] = [];
  let length = 0;
  const write = (piece: string | Uint8Array) => {
    const bytes = typeof piece === "string" ? text.encode(piece) : piece;
    pieces.push(bytes);
    length += bytes.length;
  };
  write("%PDF-1.4\n");
  const places = objects.map((parts, n) => {
    const place = length;
    for (const part of [`${n + 1} 0 obj\n`, ...parts, "\nendobj\n"]) write(part);
    return place;
  });
  const table = length;
  write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((place) => `${String(place).padStart(10, "0")} 00000 n \n`).join("")}`);
  write(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  const file = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    file.set(piece, at);
    at += piece.length;
  }
  return file;
}

/** One picture as wide as a ticket roll. */
export function picturePdf(jpeg: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const scale = Math.min(ROLL / width, LONGEST / height);
  return writePdf([{ width: width * scale, height: height * scale, picture: { kind: "jpeg", data: jpeg, width, height } }]);
}

/** Sheets for an ordinary printer, in points. */
export const PAPERS = { letter: [612, 792], a4: [595.28, 841.89] } as const;
export type Paper = keyof typeof PAPERS;
const SHEET_MARGIN = 28;

/** How many labels fit across and down. */
export const LABEL_SIZES = { big: [2, 5], medium: [3, 8], small: [4, 12] } as const;
export type LabelSize = keyof typeof LABEL_SIZES;
export const labelsPerSheet = (size: LabelSize): number => LABEL_SIZES[size][0] * LABEL_SIZES[size][1];
/** Where each label goes. `start` is the first free place of a sheet that was already used, from zero. */
export function labelPlace(n: number, paper: Paper, size: LabelSize, start = 0) {
  const [across, down] = LABEL_SIZES[size];
  const [width, height] = [(PAPERS[paper][0] - 2 * SHEET_MARGIN) / across, (PAPERS[paper][1] - 2 * SHEET_MARGIN) / down];
  const at = n + start;
  const inSheet = at % (across * down);
  return { sheet: Math.floor(at / (across * down)), x: SHEET_MARGIN + (inSheet % across) * width, y: SHEET_MARGIN + Math.floor(inSheet / across) * height, width, height };
}
/** Bars thinner than this, a fifth of a millimetre, cannot be read from an ordinary printer. */
export const THINNEST = 0.6;
