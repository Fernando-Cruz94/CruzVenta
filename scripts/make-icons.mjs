// Draws the provisional icon (white shopping cart on navy) for both apps. Run it again if the logo changes.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import electronPath from "electron";
import { _electron } from "playwright-core";

const cart = `<g fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 28h9l9 36h28l8-26H34"/></g><circle cx="44" cy="76" r="4.5" fill="#fff"/><circle cx="64" cy="76" r="4.5" fill="#fff"/>`;
const svg = (background, scale) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${background}<g transform="translate(50 50) scale(${scale}) translate(-49 -53)">${cart}</g></svg>`;
const kinds = {
  square: svg(`<rect width="100" height="100" rx="20" fill="#1a2f5f"/>`, 1),
  round: svg(`<circle cx="50" cy="50" r="50" fill="#1a2f5f"/>`, 0.9),
  foreground: svg("", 0.62),
};

const app = await _electron.launch({ executablePath: electronPath, args: [resolve("scripts/blank.cjs")] });
const page = await app.firstWindow();
const png = async (kind, size) => Buffer.from(await page.evaluate(async ([source, side]) => {
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(source)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  canvas.getContext("2d").drawImage(image, 0, 0, side, side);
  return canvas.toDataURL("image/png").split(",")[1];
}, [kinds[kind], size]), "base64");

const res = "apps/android/android/app/src/main/res";
for (const [density, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  const folder = join(res, `mipmap-${density}`);
  writeFileSync(join(folder, "ic_launcher.png"), await png("square", 48 * scale));
  writeFileSync(join(folder, "ic_launcher_round.png"), await png("round", 48 * scale));
  writeFileSync(join(folder, "ic_launcher_foreground.png"), await png("foreground", 108 * scale));
}
mkdirSync("apps/desktop/build", { recursive: true });
writeFileSync("apps/desktop/build/icon.png", await png("square", 512));
await app.close();
