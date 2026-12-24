import type { Backups, SqlDriver } from "@cruzventa/db";
import { start } from "@cruzventa/ui";

declare const __VERSION__: string;
declare global {
  interface Window { cruzventa: { database: SqlDriver; backups: Backups } }
}

const { database, backups } = window.cruzventa;
start({ version: __VERSION__, canTakePhoto: false, openDatabase: async () => database, backups });
