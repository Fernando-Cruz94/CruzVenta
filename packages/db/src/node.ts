import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { backupLabel } from "./backups.ts";
import type { SqlDriver, SqlValue, Statement } from "./driver.ts";

/** SQLite built into Node and Electron, used on Windows and by the tests. */
export class NodeSqliteDriver implements SqlDriver {
  private readonly db: DatabaseSync;
  private readonly path: string;

  constructor(path: string, { readOnly = false } = {}) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path, { readOnly });
    try {
      // FULL makes every finished save survive a power cut, not only a crash of the program.
      this.db.exec(`${readOnly ? "" : "PRAGMA journal_mode = WAL;"} PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`);
    } catch (error) {
      // A damaged file must not stay locked, or it could not be replaced.
      this.db.close();
      throw error;
    }
  }

  async all<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params).map((row) => ({ ...row })) as T[];
  }

  async batch(statements: Statement[]): Promise<void> {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const { sql, params = [] } of statements) this.db.prepare(sql).run(...params);
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async backup(label: string): Promise<void> {
    const folder = join(dirname(this.path), "backups");
    mkdirSync(folder, { recursive: true });
    const target = join(folder, `${backupLabel(label)}.db`);
    const partial = `${target}.partial`;
    if (existsSync(partial)) rmSync(partial);
    this.db.prepare("VACUUM INTO ?").run(partial);
    const copy = new DatabaseSync(partial, { readOnly: true });
    const check = copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    copy.close();
    if (check.integrity_check !== "ok") throw new Error("The backup copy is damaged");
    renameSync(partial, target);
  }

  close(): void {
    this.db.close();
  }
}
