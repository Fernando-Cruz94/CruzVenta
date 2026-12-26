import type { Backups, SqlDriver } from "@cruzventa/db";

/** What an Excel file says it is. */
export const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export interface SharedFile {
  name: string;
  type: "application/pdf" | "image/png" | typeof XLSX;
  data: Uint8Array<ArrayBuffer>;
}
/** Files a person sends or keeps, like tickets and tables. Nothing is ever sent alone. */
export interface Files {
  /** Where the person chooses. False when they went back without choosing. */
  save(file: SharedFile): Promise<boolean>;
  /** Opens the list of apps of the device. */
  share?(file: SharedFile): Promise<void>;
  /** Leaves a picture ready to be pasted in another program. */
  copyImage?(file: SharedFile): Promise<void>;
}

/** What each app (Windows, Android) gives to the shared interface. */
export interface Platform {
  version: string;
  /** True when a file input can open the device camera. */
  canTakePhoto: boolean;
  openDatabase(): Promise<SqlDriver>;
  /** How many times to try. On Android two copies of the app can overlap for a moment, for example after an update. */
  openTries?: number;
  backups: Backups;
  files: Files;
  /** Keeps the system bars readable over the chosen theme. */
  onTheme?(dark: boolean): void;
  /** Android back button. The handler returns false when there is nothing left to close. */
  onBack?(handler: () => boolean): void;
}
