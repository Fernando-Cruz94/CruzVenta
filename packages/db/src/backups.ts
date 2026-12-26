import type { SqlDriver } from "./driver.ts";
import { MIGRATIONS, migrate, SchemaError } from "./schema.ts";

/** Why a copy was made. Upgrade copies carry their versions in the name. */
export type BackupReason = "daily" | "shift" | "import" | "restore" | "upgrade";

export interface BackupFile {
  name: string;
  reason: BackupReason;
  at: string;
  size: number;
}
/** What a copy holds, so the person can recognize it before using it. */
export interface BackupSummary {
  businessName: string;
  /** When it was made. Null when the file does not say. */
  at: string | null;
  products: number;
  sales: number;
  lastSaleAt: string | null;
}
export type CheckedBackup = { status: "ready"; summary: BackupSummary } | { status: "cancelled" | "invalid" | "newer" };

/** What each platform does with files. All copies hold everything, photos included. */
export interface Backups {
  /** Copies kept inside this device, newest first. */
  list(): Promise<BackupFile[]>;
  /** Makes a verified copy inside this device and removes the ones that are too old. */
  create(reason: "daily" | "shift" | "import"): Promise<void>;
  /** Saves a verified copy where the person chooses. False when they change their mind. */
  save(suggestedName: string): Promise<boolean>;
  /** Asks for a file, or takes a copy of this device, and gets it ready without touching the current data. */
  prepare(name: string | null): Promise<CheckedBackup>;
  /** Replaces the current data with the prepared copy, keeping what was there. The interface must start again after it. */
  restore(): Promise<void>;
}

/** The preference that says when the data was last copied. It travels inside the copy. */
export const BACKUP_AT = "backup_at";
const NAME = /^cruzventa-([\w-]+?)-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z(?:SQLite)?\.db$/;
const LABELS: Record<string, BackupReason> = { daily: "daily", shift: "shift", import: "import", "before-restore": "restore" };

export const backupLabel = (label: string, now = new Date()) => `cruzventa-${label}-${now.toISOString().replace(/[:.]/g, "-")}`;

export function parseBackup(name: string, size: number): BackupFile | null {
  const match = NAME.exec(name);
  if (!match) return null;
  const [, label, day, ...time] = match as unknown as string[];
  const reason = LABELS[label!] ?? (label!.startsWith("before-v") ? "upgrade" : null);
  return reason && { name, reason, size, at: `${day}T${time[0]}:${time[1]}:${time[2]}.${time[3]}Z` };
}

export const newestFirst = (files: BackupFile[]) => files.sort((a, b) => b.at.localeCompare(a.at));

/** Keeps the newest copy of each of the last 7 days with copies and 5 weeks, the last 3 made before a big change, and the last 3 before importing. */
export function oldBackups(files: readonly BackupFile[]): string[] {
  const sorted = newestFirst([...files]);
  const usual = sorted.filter((file) => file.reason === "daily" || file.reason === "shift");
  const imports = sorted.filter((file) => file.reason === "import");
  const keep = new Set([...sorted.filter((file) => !usual.includes(file) && !imports.includes(file)).slice(0, 3), ...imports.slice(0, 3)]);
  const keepOnePer = (period: (at: Date) => number, limit: number) => {
    const seen = new Set<number>();
    for (const file of usual) {
      const key = period(new Date(file.at));
      if (seen.has(key)) continue;
      if (seen.size === limit) break;
      seen.add(key);
      keep.add(file);
    }
  };
  const day = (at: Date) => Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86_400_000;
  keepOnePer(day, 7);
  keepOnePer((at) => Math.floor(day(at) / 7), 5);
  return sorted.filter((file) => !keep.has(file)).map((file) => file.name);
}

const isWhole = async (driver: SqlDriver) => {
  const [check] = await driver.all<{ integrity_check: string }>(`PRAGMA integrity_check`);
  return check?.integrity_check === "ok" && !(await driver.all(`PRAGMA foreign_key_check`)).length;
};

/** Reads a new copy from start to end. A copy that was never read does not count. */
export async function verifyBackup(driver: SqlDriver): Promise<void> {
  const version = await driver.all(`SELECT version FROM schema_info`);
  if (!version.length || !(await isWhole(driver))) throw new Error("The backup copy is damaged");
}

/** Checks a file that may become the data of this device, and brings it to the current version. */
export async function prepareBackup(driver: SqlDriver): Promise<CheckedBackup> {
  try {
    const [info] = await driver.all<{ version: number }>(`SELECT version FROM schema_info`);
    if (!info || !(await isWhole(driver))) return { status: "invalid" };
    if (info.version > MIGRATIONS.length) return { status: "newer" };
    // It is already a copy, so it needs no other before the upgrade.
    await migrate({ all: (sql, params) => driver.all(sql, params), batch: (statements) => driver.batch(statements), backup: async () => {} });
    const [found] = await driver.all<BackupSummary & { device: string | null }>(`SELECT b.name AS businessName,
      (SELECT value FROM local_meta WHERE key = 'pref_${BACKUP_AT}') AS at, (SELECT value FROM local_meta WHERE key = 'device_id') AS device,
      (SELECT COUNT(*) FROM products WHERE deleted_at IS NULL) AS products, (SELECT COUNT(*) FROM sales) AS sales,
      (SELECT MAX(created_at) FROM sales) AS lastSaleAt FROM business b WHERE b.deleted_at IS NULL LIMIT 1`);
    if (!found?.device || !(await isWhole(driver))) return { status: "invalid" };
    const { device: _, ...summary } = found;
    return { status: "ready", summary };
  } catch (error) {
    if (error instanceof SchemaError && error.reason === "newer") return { status: "newer" };
    console.warn(error);
    return { status: "invalid" };
  }
}
