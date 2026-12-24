import { contextBridge, ipcRenderer } from "electron";
import type { SqlDriver } from "@cruzventa/db";
import { ALL, BATCH } from "./channels.ts";

const driver: Pick<SqlDriver, "all" | "batch"> = {
  all: (sql, params) => ipcRenderer.invoke(ALL, sql, params),
  batch: (statements) => ipcRenderer.invoke(BATCH, statements),
};
contextBridge.exposeInMainWorld("cruzventa", driver);
