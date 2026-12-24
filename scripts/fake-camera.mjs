// Makes a short film of bar codes for the camera of the checks: each code for a while, with nothing in between.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";

const wasm = readFileSync(createRequire(import.meta.url).resolve("zxing-wasm/writer/zxing_writer.wasm"));
prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) } });
const [WIDTH, HEIGHT, RATE] = [1280, 720, 10];

async function frame(code) {
  const picture = Buffer.alloc(WIDTH * HEIGHT, 150);
  if (code) {
    const { symbol } = await writeBarcode(code, { format: "EAN13", scale: 1 });
    const [scale, tall] = [6, 300];
    const [left, top] = [Math.round((WIDTH - symbol.width * scale) / 2), 200];
    picture.fill(235, 0);
    for (let y = top; y < top + tall; y++) for (let x = 0; x < symbol.width * scale; x++) {
      picture[y * WIDTH + left + x] = symbol.data[Math.floor(x / scale)] ? 235 : 20;
    }
  }
  return Buffer.concat([Buffer.from("FRAME\n"), picture, Buffer.alloc((WIDTH * HEIGHT) / 2, 128)]);
}

export async function film(path, codes, seconds = 1.6) {
  const blank = Array(Math.round(RATE * 1.3)).fill(await frame(null));
  const parts = [Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F${RATE}:1 Ip A1:1 C420\n`)];
  for (const code of codes) parts.push(...blank, ...Array(Math.round(RATE * seconds)).fill(await frame(code)));
  writeFileSync(path, Buffer.concat(parts));
}
