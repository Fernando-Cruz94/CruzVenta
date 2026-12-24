import type { SqlDriver } from "@cruzventa/db";
import { start } from "@cruzventa/ui";

declare const __VERSION__: string;
declare global {
  interface Window { cruzventa: SqlDriver }
}

start({ version: __VERSION__, canTakePhoto: false, openDatabase: async () => window.cruzventa });
