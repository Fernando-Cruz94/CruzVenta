import { CapacitorSQLite, SQLiteConnection } from "@capacitor-community/sqlite";
import type { SqlDriver, SqlValue } from "@cruzventa/db";

const NAME = "cruzventa";

/** SQLite on Android. Saves wait in line, because the device has a single connection. */
export async function openDatabase(): Promise<SqlDriver> {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  // After a reload the native side may still hold the old connection.
  await sqlite.checkConnectionsConsistency().catch(() => undefined);
  const { result: exists } = await sqlite.isConnection(NAME, false);
  const db = exists ? await sqlite.retrieveConnection(NAME, false) : await sqlite.createConnection(NAME, false, "no-encryption", 1, false);
  if (!(await db.isDBOpen()).result) await db.open();
  await db.query("PRAGMA synchronous = FULL");
  await db.query("PRAGMA foreign_keys = ON");

  let last: Promise<unknown> = Promise.resolve();
  const inLine = <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work, work);
    last = next;
    return next;
  };
  return {
    all: <T>(sql: string, params: SqlValue[] = []) => inLine(async () => ((await db.query(sql, params)).values ?? []) as T[]),
    batch: (statements) => inLine(async () => {
      await db.executeSet(statements.map(({ sql, params = [] }) => ({ statement: sql, values: params })), true);
    }),
  };
}
