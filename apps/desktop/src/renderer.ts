import type { Backups, SqlDriver } from "@cruzventa/db";
import { start, type Files } from "@cruzventa/ui";

declare const __VERSION__: string;
declare global {
  interface Window { cruzventa: { database: SqlDriver; backups: Backups; files: Files } }
}

const { database, backups, files } = window.cruzventa;
start({ version: __VERSION__, canTakePhoto: false, openDatabase: async () => database, backups, files });
