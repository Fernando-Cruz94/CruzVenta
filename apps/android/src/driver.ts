import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from "@capacitor-community/sqlite";
import { registerPlugin } from "@capacitor/core";
import {
  backupLabel, newestFirst, oldBackups, parseBackup, prepareBackup, verifyBackup, type Backups, type SqlDriver, type SqlValue,
} from "@cruzventa/db";

/** The part written in Java: it moves whole files. Names go without the suffix the database plugin adds. */
interface BackupFiles {
  list(): Promise<{ folder: string; files: Array<{ name: string; size: number }> }>;
  remove(options: { name: string }): Promise<void>;
  save(options: { name: string; title: string }): Promise<{ done: boolean }>;
  pick(options: { name: string }): Promise<{ done: boolean }>;
  rename(options: { from: string; name: string }): Promise<void>;
  duplicate(options: { from: string; name: string }): Promise<void>;
  replace(options: { from: string; keepAs: string; healthy: boolean }): Promise<void>;
}

const NAME = "cruzventa";
const CANDIDATE = `${NAME}-candidate`;
const EXPORT = `${NAME}-export`;
/** A copy gets its real name only once it is complete and checked. */
const PARTIAL = `${NAME}-partial`;
const SUFFIX = "SQLite.db";
const files = registerPlugin<BackupFiles>("BackupFiles");
const sqlite = new SQLiteConnection(CapacitorSQLite);
let current: SQLiteDBConnection | null = null;

// Work on the data waits in line, because the device has a single connection.
let last: Promise<unknown> = Promise.resolve();
const inLine = <T>(work: () => Promise<T>): Promise<T> => {
  const next = last.then(work, work);
  last = next;
  return next;
};
// Copies have their own line: they wait for each other, and choosing a file does not stop the rest.
let lastCopy: Promise<unknown> = Promise.resolve();
const oneCopy = <T>(work: () => Promise<T>): Promise<T> => {
  const next = lastCopy.then(work, work);
  lastCopy = next;
  return next;
};

const driverOf = (connection: SQLiteDBConnection): Omit<SqlDriver, "backup"> => ({
  all: async <T>(sql: string, params: SqlValue[] = []) => ((await connection.query(sql, params)).values ?? []) as T[],
  batch: async (statements) => { await connection.executeSet(statements.map(({ sql, params = [] }) => ({ statement: sql, values: params })), true); },
});

async function connect(name: string, readonly = false): Promise<SQLiteDBConnection> {
  const { result: exists } = await sqlite.isConnection(name, readonly);
  const db = exists ? await sqlite.retrieveConnection(name, readonly) : await sqlite.createConnection(name, false, "no-encryption", 1, readonly);
  if (!(await db.isDBOpen()).result) await db.open();
  if (!readonly) {
    await db.query("PRAGMA synchronous = FULL");
    await db.query("PRAGMA foreign_keys = ON");
  }
  return db;
}

/** Opens another file, always closing it afterwards. */
async function withFile<T>(name: string, readonly: boolean, work: (driver: SqlDriver) => Promise<T>): Promise<T> {
  try {
    return await work(driverOf(await connect(name, readonly)));
  } finally {
    await sqlite.closeConnection(name, readonly).catch(() => undefined);
  }
}

/** Copies the whole database next to it, and reads the copy to be sure it works. */
async function copyTo(name: string): Promise<void> {
  if (!current || !/^[\w-]+$/.test(name)) throw new Error("The copy has no place to go");
  const { folder } = await files.list();
  await files.remove({ name: PARTIAL });
  try {
    await current.query("VACUUM INTO ?", [`${folder}/${PARTIAL}${SUFFIX}`]);
    await withFile(PARTIAL, true, verifyBackup);
    await files.rename({ from: PARTIAL, name });
  } catch (error) {
    await files.remove({ name: PARTIAL }).catch(() => undefined);
    throw error;
  }
}

async function listCopies() {
  return newestFirst((await files.list()).files.flatMap(({ name, size }) => parseBackup(name, size) ?? []));
}
/** Too many copies is not a failure: the new one is already safe. */
async function removeOld(): Promise<void> {
  try {
    for (const name of oldBackups(await listCopies())) await files.remove({ name: name.replace(SUFFIX, "") });
  } catch (error) {
    console.warn(error);
  }
}

export async function openDatabase(): Promise<SqlDriver> {
  // Trying again starts from the beginning.
  if (current) await sqlite.closeConnection(NAME, false).catch(() => undefined);
  current = null;
  // After a reload the native side may still hold the old connection.
  await sqlite.checkConnectionsConsistency().catch(() => undefined);
  // Left behind when the app ended halfway through a copy.
  for (const name of [PARTIAL, EXPORT, CANDIDATE]) await files.remove({ name }).catch(() => undefined);
  current = await connect(NAME);
  const now = () => {
    if (!current) throw new Error("The database is not open");
    return driverOf(current);
  };
  return {
    backup: (label) => inLine(() => copyTo(backupLabel(label))),
    all: (sql, params) => inLine(async () => now().all(sql, params)),
    batch: (statements) => inLine(async () => now().batch(statements)),
  };
}

export const backups: Backups = {
  list: listCopies,
  create: (reason) => oneCopy(async () => {
    await inLine(() => copyTo(backupLabel(reason)));
    await removeOld();
  }),
  save: (title) => oneCopy(async () => {
    try {
      await inLine(() => copyTo(EXPORT));
      return (await files.save({ name: EXPORT, title })).done;
    } finally {
      await files.remove({ name: EXPORT }).catch(() => undefined);
    }
  }),
  prepare: (name) => oneCopy(async () => {
    await files.remove({ name: CANDIDATE });
    if (name === null) {
      if (!(await files.pick({ name: CANDIDATE })).done) return { status: "cancelled" };
    } else {
      await files.duplicate({ from: name.replace(SUFFIX, ""), name: CANDIDATE });
    }
    const result = await withFile(CANDIDATE, false, prepareBackup).catch(() => ({ status: "invalid" as const }));
    if (result.status !== "ready") await files.remove({ name: CANDIDATE });
    return result;
  }),
  restore: () => oneCopy(() => inLine(async () => {
    const healthy = current !== null;
    current = null;
    const closing = sqlite.closeConnection(NAME, false);
    // A damaged file may not even close; it is replaced all the same.
    await (healthy ? closing : closing.catch(() => undefined));
    try {
      await files.replace({ from: CANDIDATE, keepAs: backupLabel("before-restore"), healthy });
      await removeOld();
    } catch (error) {
      current = await connect(NAME).catch(() => null);
      throw error;
    }
    location.reload();
  })),
};
