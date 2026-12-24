import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, type IpcMainInvokeEvent } from "electron";
import { migrate, SchemaError, type SqlValue, type Statement } from "@cruzventa/db";
import { NodeSqliteDriver } from "@cruzventa/db/node";
import { ALL, BATCH } from "./channels.ts";

const ORIGIN = "app://cruzventa";
const UI = join(__dirname, "ui");
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// Lets the checks use a throwaway folder instead of the real data.
const testFolder = process.env.CRUZVENTA_DATA_DIR;
if (testFolder) app.setPath("userData", testFolder);

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true } }]);

let window: BrowserWindow | null = null;
let driver: NodeSqliteDriver | null = null;

function serveInterface(): void {
  protocol.handle("app", async (request) => {
    const url = new URL(request.url);
    const file = normalize(join(UI, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname)));
    if (url.host !== "cruzventa" || !file.startsWith(UI + sep)) return new Response(null, { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", CSP);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(response.body, { status: response.status, headers });
  });
}

function connectDatabase(database: NodeSqliteDriver): void {
  const trusted = (event: IpcMainInvokeEvent) => {
    if (event.senderFrame?.origin !== ORIGIN) throw new Error("Untrusted sender");
  };
  ipcMain.handle(ALL, (event, sql: string, params?: SqlValue[]) => { trusted(event); return database.all(sql, params); });
  ipcMain.handle(BATCH, (event, statements: Statement[]) => { trusted(event); return database.batch(statements); });
}

function createWindow(): void {
  window = new BrowserWindow({
    width: 1280, height: 800, minWidth: 420, minHeight: 520, show: false, title: "CruzVenta", backgroundColor: "#edf0f5",
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.once("ready-to-show", () => window?.show());
  window.on("closed", () => { window = null; });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  void window.loadURL(`${ORIGIN}/`);
}

async function begin(): Promise<void> {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
  driver = new NodeSqliteDriver(join(app.getPath("userData"), "data", "cruzventa.db"));
  // Upgrades run here, where a safety copy can be made. A failure is explained by the interface itself.
  await migrate(driver).catch((error: unknown) => { if (!(error instanceof SchemaError)) throw error; });
  serveInterface();
  connectDatabase(driver);
  createWindow();
}

// Two copies of the program must never share one database.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => driver?.close());
  app.whenReady().then(begin).catch((error: unknown) => {
    console.error(error);
    dialog.showErrorBox(
      "CruzVenta",
      "No se pudieron abrir los datos. No se borró nada. Reinicia el equipo e intenta de nuevo.\n\nYour data could not be opened. Nothing was deleted. Restart the device and try again.",
    );
    app.exit(1);
  });
}
