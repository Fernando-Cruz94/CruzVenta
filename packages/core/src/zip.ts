export class ZipError extends Error {
  readonly reason: "damaged" | "locked" | "too_big";
  constructor(reason: "damaged" | "locked" | "too_big") {
    super(`Cannot read the file: ${reason}`);
    this.reason = reason;
  }
}

export type Bytes = Uint8Array<ArrayBuffer>;

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});
function crc32(data: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of data) value = (value >>> 8) ^ CRC[(value ^ byte) & 255]!;
  return (value ^ 0xffffffff) >>> 0;
}

/** Sends the data through a stream. Stops when more than `limit` comes out, whatever the file says about itself. */
async function through(data: Bytes, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Bytes> {
  const pieces: Uint8Array[] = [];
  let length = 0;
  const reader = new Blob([data]).stream().pipeThrough<Uint8Array>(stream).getReader();
  for (let { done, value } = await reader.read(); !done; { done, value } = await reader.read()) {
    length += value!.length;
    if (length > limit) {
      void reader.cancel().catch(() => undefined);
      throw new ZipError("too_big");
    }
    pieces.push(value!);
  }
  return join(pieces, length);
}
function join(pieces: readonly Uint8Array[], length: number): Bytes {
  const all = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  return all;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** The first day a zip can say: the files inside carry no date. */
const DAY = 0x21;

/** Packs a few files. Their names must be plain ASCII. */
export async function zip(files: ReadonlyArray<{ name: string; data: Bytes }>): Promise<Bytes> {
  const text = new TextEncoder();
  const pieces: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  let at = 0;
  let listSize = 0;
  for (const { name, data } of files) {
    const packed = await through(data, new CompressionStream("deflate-raw"));
    const title = text.encode(name);
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint16(4, 8, true);
    common.setUint16(8, DAY, true);
    common.setUint32(10, crc32(data), true);
    common.setUint32(14, packed.length, true);
    common.setUint32(18, data.length, true);
    common.setUint16(22, title.length, true);
    const local = new Uint8Array(30 + title.length);
    new DataView(local.buffer).setUint32(0, LOCAL, true);
    local.set(new Uint8Array(common.buffer), 4);
    local.set(title, 30);
    const central = new Uint8Array(46 + title.length);
    const view = new DataView(central.buffer);
    view.setUint32(0, CENTRAL, true);
    view.setUint16(4, 20, true);
    central.set(new Uint8Array(common.buffer), 6);
    view.setUint32(42, at, true);
    central.set(title, 46);
    pieces.push(local, packed);
    list.push(central);
    at += local.length + packed.length;
    listSize += central.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, listSize, true);
  end.setUint32(16, at, true);
  return join([...pieces, ...list, new Uint8Array(end.buffer)], at + listSize + 22);
}

/** Opens a zip and gives a way to read each file. All together they cannot take more than `limit`. */
export function unzip(data: Bytes, limit: number): (name: string) => Promise<Bytes | null> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const text = new TextDecoder();
  const entries = new Map<string, { method: number; mark: number; packed: number; at: number }>();
  try {
    let end = data.length - 22;
    // A comment can come after the end, but never longer than this.
    const first = Math.max(0, end - 0xffff);
    while (end >= first && view.getUint32(end, true) !== END) end--;
    if (end < first) throw new ZipError("damaged");
    let at = view.getUint32(end + 16, true);
    for (let left = view.getUint16(end + 10, true); left > 0; left--) {
      if (view.getUint32(at, true) !== CENTRAL) throw new ZipError("damaged");
      if (view.getUint16(at + 8, true) & 1) throw new ZipError("locked");
      const [nameSize, extra, comment] = [28, 30, 32].map((place) => view.getUint16(at + place, true)) as [number, number, number];
      entries.set(text.decode(data.subarray(at + 46, at + 46 + nameSize)), {
        method: view.getUint16(at + 10, true), mark: view.getUint32(at + 16, true), packed: view.getUint32(at + 20, true), at: view.getUint32(at + 42, true),
      });
      at += 46 + nameSize + extra + comment;
    }
  } catch (error) {
    throw error instanceof ZipError ? error : new ZipError("damaged");
  }
  let left = limit;
  return async (name) => {
    const entry = entries.get(name);
    if (!entry) return null;
    try {
      const start = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true);
      const packed = data.subarray(start, start + entry.packed);
      if (packed.length !== entry.packed || (entry.method !== 0 && entry.method !== 8)) throw new ZipError("damaged");
      if (entry.method === 0 && packed.length > left) throw new ZipError("too_big");
      const found = entry.method === 0 ? packed.slice() : await through(packed.slice(), new DecompressionStream("deflate-raw"), left);
      // One wrong bit could be another price.
      if (crc32(found) !== entry.mark) throw new ZipError("damaged");
      left -= found.length;
      return found;
    } catch (error) {
      throw error instanceof ZipError ? error : new ZipError("damaged");
    }
  };
}
