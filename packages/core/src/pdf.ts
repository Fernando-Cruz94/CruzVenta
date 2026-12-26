/** The width of a ticket roll, 80 millimetres, and the longest page every reader opens, in points. */
const ROLL = 226.77;
const LONGEST = 14_400;

/** A PDF of one page with one JPEG picture, as wide as a ticket roll. A picture keeps any letter or symbol as it was seen. */
export function picturePdf(jpeg: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder();
  const scale = Math.min(ROLL / width, LONGEST / height);
  const page = [width * scale, height * scale].map((side) => side.toFixed(2)).join(" ");
  const content = `q ${page.replace(" ", " 0 0 ")} 0 0 cm /P Do Q`;
  const objects: Array<Array<string | Uint8Array>> = [
    ["<< /Type /Catalog /Pages 2 0 R >>"],
    ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page}] /Resources << /XObject << /P 4 0 R >> >> /Contents 5 0 R >>`],
    [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, "\nendstream"],
    [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`],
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
