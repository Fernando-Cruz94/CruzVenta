import { writeFile } from "node:fs/promises";
import { basename, extname, join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, net, protocol, session, type IpcMainInvokeEvent } from "electron";
import { migrate, type SqlValue, type Statement } from "@cruzventa/db";
import { NodeSqliteDriver } from "@cruzventa/db/node";
import { NodeBackups } from "@cruzventa/db/node-backups";
import { ALL, BACKUP_CREATE, BACKUP_LIST, BACKUP_PREPARE, BACKUP_RESTORE, BACKUP_SAVE, BATCH, FILE_SAVE, IMAGE_COPY } from "./channels.ts";

const ORIGIN = "app://cruzventa";
const UI = join(__dirname, "ui");
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// Lets the checks use a throwaway folder instead of the real data.
const testFolder = process.env.CRUZVENTA_DATA_DIR;
if (testFolder) app.setPath("userData", testFolder);

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let window: BrowserWindow | null = null;
let driver: NodeSqliteDriver | null = null;
let backups: NodeBackups;
let databasePath = "";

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

/** Without a working file the program still opens, so the person can go back to a copy. */
async function openDatabase(): Promise<void> {
  try {
    driver = new NodeSqliteDriver(databasePath);
    // Upgrades run here, where a safety copy can be made. A failure is explained by the interface itself.
    await migrate(driver);
  } catch (error) {
    console.warn(error);
  }
}

function closeDatabase(): void {
  driver?.close();
  driver = null;
}

/** With or without the final slash, depending on who asks. */
const isOurs = (address: string) => address === ORIGIN || address.startsWith(`${ORIGIN}/`);

/** Everything the interface may ask for. Only its own page is listened to. */
function handle<Args extends unknown[]>(channel: string, action: (...args: Args) => unknown): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (event.senderFrame?.origin !== ORIGIN) throw new Error("Untrusted sender");
    return action(...(args as Args));
  });
}

const FILE_TYPES = [{ name: "CruzVenta", extensions: ["cruzventa"] }];

function connectDatabase(): void {
  const database = () => {
    if (!driver) throw new Error("The database is not open");
    return driver;
  };
  handle(ALL, (sql: string, params?: SqlValue[]) => database().all(sql, params));
  handle(BATCH, (statements: Statement[]) => database().batch(statements));

  handle(FILE_SAVE, async (suggestedName: string, data: Uint8Array) => {
    const name = basename(suggestedName);
    const extension = extname(name).slice(1);
    if (extension !== "pdf" && extension !== "png" && extension !== "xlsx") throw new Error("Unknown kind of file");
    const { canceled, filePath } = await dialog.showSaveDialog(window!, { defaultPath: join(app.getPath("documents"), name), filters: [{ name: extension === "xlsx" ? "Excel" : extension.toUpperCase(), extensions: [extension] }] });
    if (canceled || !filePath) return false;
    await writeFile(filePath, data);
    return true;
  });
  handle(IMAGE_COPY, async (data: Uint8Array<ArrayBuffer>) => {
    if (nativeImage.createFromBuffer(Buffer.from(data)).isEmpty()) throw new Error("The picture is not valid");
    await clipboard.write([new ClipboardItem({ "image/png": new Blob([data], { type: "image/png" }) })]);
  });

  handle(BACKUP_LIST, () => backups.list());
  handle(BACKUP_CREATE, (reason: string) => {
    if (reason !== "daily" && reason !== "shift" && reason !== "import") throw new Error("Unknown reason");
    return backups.create(reason);
  });
  handle(BACKUP_SAVE, async (suggestedName: string) => {
    const defaultPath = join(app.getPath("documents"), basename(suggestedName));
    const { canceled, filePath } = await dialog.showSaveDialog(window!, { defaultPath, filters: FILE_TYPES });
    if (canceled || !filePath) return false;
    await backups.export(filePath);
    return true;
  });
  handle(BACKUP_PREPARE, async (name: string | null) => {
    if (name !== null) return backups.prepare({ name });
    const { canceled, filePaths } = await dialog.showOpenDialog(window!, { properties: ["openFile"], filters: FILE_TYPES });
    return canceled || !filePaths[0] ? { status: "cancelled" } : backups.prepare({ path: filePaths[0] });
  });
  handle(BACKUP_RESTORE, async () => {
    // A copy in progress is still reading the data.
    await backups.idle();
    const healthy = driver !== null;
    closeDatabase();
    try {
      backups.replace({ healthy });
    } finally {
      await openDatabase();
    }
    setImmediate(() => window?.webContents.reload());
  });
}

function createWindow(): void {
  window = new BrowserWindow({
    width: 1280, height: 800, minWidth: 420, minHeight: 520, show: false, title: "CruzVenta", backgroundColor: "#edf0f5",
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  // During the checks it must not take the keyboard from whoever is using the computer.
  window.once("ready-to-show", () => (testFolder ? window?.showInactive() : window?.show()));
  window.on("closed", () => { window = null; });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  void window.loadURL(`${ORIGIN}/`);
}

async function begin(): Promise<void> {
  Menu.setApplicationMenu(null);
  // Only the camera, only for our own page: it reads bar codes.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, allow, details) => {
    const types = "mediaTypes" in details ? details.mediaTypes ?? [] : [];
    allow(permission === "media" && isOurs(details.requestingUrl) && types.length > 0 && types.every((type) => type === "video"));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin, details) => permission === "media" && isOurs(origin) && details.mediaType !== "audio");
  databasePath = join(app.getPath("userData"), "data", "cruzventa.db");
  backups = new NodeBackups(databasePath, join(__dirname, "backup-worker.cjs"));
  await openDatabase();
  serveInterface();
  connectDatabase();
  createWindow();
}

// Two copies of the program must never share one database.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!window) return createWindow();
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  // The copy made at the end of a shift is finished even if the window is closed right away.
  app.on("window-all-closed", () => void backups.idle().then(() => { if (!window) app.quit(); }));
  app.on("will-quit", closeDatabase);
  app.whenReady().then(begin).catch((error: unknown) => {
    console.error(error);
    dialog.showErrorBox(
      "CruzVenta",
      "No se pudieron abrir los datos. No se borró nada. Reinicia el equipo e intenta de nuevo.\n\nYour data could not be opened. Nothing was deleted. Restart the device and try again.",
    );
    app.exit(1);
  });
}
