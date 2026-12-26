// The data is busy for a moment while the Android app opens: it has to try again, not give up.
import assert from "node:assert/strict";
import { apk, button, check, field, install, open, page, problems } from "./android-app.mjs";

await check("Android busy check", async () => {
  await install(process.env.CRUZVENTA_APK ?? apk);
  await open();
  await field("Nombre del negocio").fill("Pulpería La Esquina");
  await field("Moneda principal").selectOption("NIO");
  await button("Empezar").click();
  await button("Productos").waitFor();
  // The first two readings are answered as another copy of the app would make them fail
  await page.addInitScript(() => {
    globalThis.refused = 0;
    const refuse = () => {
      const bridge = globalThis.androidBridge;
      if (!bridge) return;
      clearInterval(waiting);
      const send = bridge.postMessage.bind(bridge);
      Object.defineProperty(bridge, "postMessage", { value: (text) => {
        const call = JSON.parse(text);
        if (call.pluginId !== "CapacitorSQLite" || call.methodName !== "query" || globalThis.refused >= 2) return send(text);
        globalThis.refused++;
        setTimeout(() => globalThis.Capacitor.fromNative({ callbackId: call.callbackId, pluginId: call.pluginId, methodName: call.methodName, success: false, error: { message: "database is locked" } }), 5);
      } });
    };
    const waiting = setInterval(refuse, 0);
    refuse();
  });
  await page.reload();
  await button("Inicio").or(page.getByText("No se pudieron abrir los datos")).first().waitFor({ timeout: 15_000 });
  assert.ok(await page.evaluate(() => globalThis.refused) > 0, "Nothing was refused");
  assert.equal(await page.getByText("No se pudieron abrir los datos").count(), 0, "It gave up");
  assert.equal(await page.evaluate(() => globalThis.refused), 2);
  problems.length = 0;
});
