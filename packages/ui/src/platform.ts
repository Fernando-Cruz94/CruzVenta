import type { Backups, SqlDriver } from "@cruzventa/db";

/** What each app (Windows, Android) gives to the shared interface. */
export interface Platform {
  version: string;
  /** True when a file input can open the device camera. */
  canTakePhoto: boolean;
  openDatabase(): Promise<SqlDriver>;
  backups: Backups;
  /** Keeps the system bars readable over the chosen theme. */
  onTheme?(dark: boolean): void;
  /** Android back button. The handler returns false when there is nothing left to close. */
  onBack?(handler: () => boolean): void;
}
