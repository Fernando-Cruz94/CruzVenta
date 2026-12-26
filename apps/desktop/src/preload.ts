import { contextBridge, ipcRenderer } from "electron";
import type { Backups, SqlDriver } from "@cruzventa/db";
import { ALL, BACKUP_CREATE, BACKUP_LIST, BACKUP_PREPARE, BACKUP_RESTORE, BACKUP_SAVE, BATCH, FILE_SAVE, IMAGE_COPY } from "./channels.ts";

const database: Pick<SqlDriver, "all" | "batch"> = {
  all: (sql, params) => ipcRenderer.invoke(ALL, sql, params),
  batch: (statements) => ipcRenderer.invoke(BATCH, statements),
};
const backups: Backups = {
  list: () => ipcRenderer.invoke(BACKUP_LIST),
  create: (reason) => ipcRenderer.invoke(BACKUP_CREATE, reason),
  save: (suggestedName) => ipcRenderer.invoke(BACKUP_SAVE, suggestedName),
  prepare: (name) => ipcRenderer.invoke(BACKUP_PREPARE, name),
  restore: () => ipcRenderer.invoke(BACKUP_RESTORE),
};
const files = {
  save: (file: { name: string; data: Uint8Array }) => ipcRenderer.invoke(FILE_SAVE, file.name, file.data),
  copyImage: (file: { data: Uint8Array }) => ipcRenderer.invoke(IMAGE_COPY, file.data),
};
contextBridge.exposeInMainWorld("cruzventa", { database, backups, files });
