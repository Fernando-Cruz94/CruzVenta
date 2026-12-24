// Opens the real Windows program for the checks, with a throwaway folder and made-up data.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import electronPath from "electron";
import { _electron } from "playwright-core";

const packaged = process.env.CRUZVENTA_EXE;
export const data = mkdtempSync(join(tmpdir(), "cruzventa-check-"));
const shots = resolve(process.argv[2] ?? join(tmpdir(), "cruzventa-shots"));
mkdirSync(shots, { recursive: true });
export const problems = [];
export let app;
export let page;

/** With `film`, that video is what the camera sees. */
export async function launch({ film } = {}) {
  const camera = film ? ["--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${film}`] : [];
  app = await _electron.launch({
    executablePath: packaged ?? electronPath, args: [...(packaged ? [] : [resolve("apps/desktop")]), ...camera],
    env: { ...process.env, CRUZVENTA_DATA_DIR: data },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(5000);
  page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
  page.on("pageerror", (error) => problems.push(String(error)));
}
export async function close() {
  await app?.close();
  app = null;
}
/** Ends the program the way a power cut would, and opens it again. */
export async function crash() {
  const closed = app.waitForEvent("close");
  process.kill(await app.evaluate(() => process.pid), "SIGKILL");
  await closed;
  await new Promise((done) => setTimeout(done, 500));
  await launch();
}
export const resize = (width, height) => app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
export const button = (name) => page.getByRole("button", { name, exact: true });
export const field = (name) => page.getByLabel(name, { exact: true });
export async function shot(name) {
  await page.waitForTimeout(180);
  const wide = await page.evaluate(() => [...document.querySelectorAll(".main *, dialog *")]
    .filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).overflowX === "visible" && getComputedStyle(e).display !== "inline")
    .map((e) => `${e.tagName}.${e.className}`));
  assert.deepEqual(wide, [], `Something does not fit in ${name}`);
  await page.screenshot({ path: join(shots, `${name}.png`) });
}
export async function checkTouch() {
  const small = await page.evaluate(() => [...document.querySelectorAll("button, input:not([hidden]), select")]
    .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 40 && e.type !== "checkbox").map((e) => e.outerHTML.slice(0, 90)));
  assert.deepEqual(small, [], "Too small for a finger");
}
/** Runs a check, keeps a picture of any failure and always cleans up. */
export async function check(name, steps) {
  try {
    await launch();
    await steps();
    assert.deepEqual(problems, []);
    console.log(`${name} passed. Screenshots: ${shots}`);
  } catch (error) {
    await page?.screenshot({ path: join(shots, `failure-${name}.png`) }).catch(() => {});
    console.error(error, problems);
    process.exitCode = 1;
  } finally {
    await app?.close().catch(() => {});
    rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  }
}
