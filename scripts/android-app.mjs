// Drives the Android app on a running emulator for the checks, sized as a tablet, with made-up data.
// It erases the app's data first, so it refuses to run on a real device.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _android } from "playwright-core";

const adbPath = join(process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA, "Android", "Sdk"), "platform-tools", "adb.exe");
export const pkg = "com.cruzventa.app";
const shots = resolve(process.argv[2] ?? join(tmpdir(), "cruzventa-shots"));
mkdirSync(shots, { recursive: true });
const [device] = (await _android.devices()).filter((d) => d.serial().startsWith("emulator-"));
assert.ok(device, "Start the emulator first");
export const adb = (...args) => execFileSync(adbPath, ["-s", device.serial(), ...args], { maxBuffer: 1 << 27 });
export const shell = (command) => adb("shell", command).toString();
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export const shot = async (name) => { await wait(500); writeFileSync(join(shots, `${name}.png`), adb("exec-out", "screencap", "-p")); };

export let page;
export const problems = [];
export async function open() {
  shell(`am start -W -n ${pkg}/.MainActivity`);
  page = await (await device.webView({ pkg })).page();
  page.setDefaultTimeout(8000);
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${m.text()} ${m.location().url}`); });
  page.on("pageerror", (e) => problems.push(String(e)));
}
export const button = (name) => page.getByRole("button", { name, exact: true });
export const field = (name) => page.getByLabel(name, { exact: true });
export const row = (name) => page.locator(".product-row", { hasText: name });
/** A real finger on the screen, not a simulated click. */
export async function tap(target) {
  // The keyboard moves everything while it opens: wait until the target stays in one place.
  let box = null;
  for (let still = 0, redrawn = 0; still < 2;) {
    try {
      await target.scrollIntoViewIfNeeded();
    } catch (error) {
      // The screen was drawn again just then: look for it once more.
      if (!/not attached/.test(String(error)) || ++redrawn > 5) throw error;
      still = 0;
      continue;
    }
    const now = await target.boundingBox();
    still = box && now && now.x === box.x && now.y === box.y ? still + 1 : 0;
    box = now;
    await wait(80);
  }
  const scale = await page.evaluate(() => window.devicePixelRatio);
  shell(`input tap ${Math.round((box.x + box.width / 2) * scale)} ${Math.round((box.y + box.height / 2) * scale)}`);
}
/** Taps something of Android itself, outside the app. */
export async function tapSystem(pattern) {
  let screen = "";
  for (let n = 0; n < 15; n++) {
    try {
      shell("uiautomator dump /sdcard/ui.xml");
      screen = shell("cat /sdcard/ui.xml");
    } catch { screen = ""; }
    for (const [node] of screen.matchAll(/<node [^>]*>/g)) {
      if (!pattern.test(node) || !/enabled="true"/.test(node)) continue;
      const [, x1, y1, x2, y2] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node).map(Number);
      shell(`input tap ${(x1 + x2) >> 1} ${(y1 + y2) >> 1}`);
      return;
    }
    await wait(400);
  }
  assert.fail(`Not on screen: ${pattern}`);
}
export const back = async () => { shell("input keyevent 4"); await wait(400); };

export const apk = resolve("apps/android/android/app/build/outputs/apk/debug/app-debug.apk");
export async function install(file) {
  try { adb("uninstall", pkg); } catch { /* it was not installed */ }
  adb("install", resolve(file));
  await wait(1500);
}
export const folder = mkdtempSync(join(tmpdir(), "cruzventa-android-"));

/** Runs a check, keeps a picture of any failure and always leaves the emulator as it was. */
export async function check(name, steps) {
  try {
    shell("wm size 1600x2560; wm density 320; settings put system accelerometer_rotation 0; settings put system user_rotation 1");
    await steps();
    assert.deepEqual(problems, []);
    console.log(`${name} passed. Screenshots: ${shots}`);
  } catch (error) {
    console.error(error, problems);
    await shot(`a-failure-${name}`);
    process.exitCode = 1;
  } finally {
    shell("wm size reset; wm density reset; settings put system user_rotation 0");
    rmSync(folder, { recursive: true, force: true });
    await device.close();
  }
}
