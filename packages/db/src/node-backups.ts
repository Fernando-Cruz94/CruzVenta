import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Worker } from "node:worker_threads";
import type { BackupTask } from "./backup-worker.ts";
import { backupLabel, newestFirst, oldBackups, parseBackup, type BackupFile, type CheckedBackup } from "./backups.ts";

/** Copies and restores the database file on Windows. */
export class NodeBackups {
  private readonly database: string;
  private readonly worker: string | URL;
  private readonly folder: string;
  private readonly candidate: string;
  /** Copies never run two at a time. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(database: string, worker: string | URL) {
    this.database = database;
    this.worker = worker;
    this.folder = join(dirname(database), "backups");
    this.candidate = join(dirname(database), "candidate.db");
    mkdirSync(this.folder, { recursive: true });
    // Left behind when the program ended halfway through a copy.
    for (const name of readdirSync(this.folder)) if (/\.(partial|temporary)(-journal)?$/.test(name)) rmSync(join(this.folder, name), { force: true });
    this.dropCandidate();
  }

  list(): BackupFile[] {
    return newestFirst(readdirSync(this.folder).flatMap((name) => parseBackup(name, statSync(join(this.folder, name)).size) ?? []));
  }

  async create(label: string): Promise<void> {
    await this.run({ kind: "copy", source: this.database, target: join(this.folder, `${backupLabel(label)}.db`) });
    this.removeOld();
  }

  async export(target: string): Promise<void> {
    await this.run({ kind: "export", source: this.database, target, temporary: join(this.folder, "export.temporary") });
  }

  /** Waits for the copy in progress, if there is one. */
  async idle(): Promise<void> {
    await this.last;
  }

  /** Accepts a full path, or the name of a copy of this device. */
  async prepare(file: { path: string } | { name: string }): Promise<CheckedBackup> {
    const source = "path" in file ? file.path : parseBackup(file.name, 0) && join(this.folder, file.name);
    if (!source) return { status: "invalid" };
    this.dropCandidate();
    const result = await this.run<CheckedBackup>({ kind: "prepare", source, target: this.candidate });
    if (result.status !== "ready") this.dropCandidate();
    return result;
  }

  /**
   * Swaps the data for the prepared copy. The database must be closed.
   * The last step is a single rename: a power cut leaves the old data or the new, never a mix.
   */
  replace({ healthy }: { healthy: boolean }): void {
    if (!existsSync(this.candidate) || existsSync(`${this.candidate}-wal`)) throw new Error("There is no copy ready");
    const leftovers = ["-wal", "-shm"].map((suffix) => `${this.database}${suffix}`).filter(existsSync);
    // After a clean close they are gone. Otherwise the main file may not have the last sales yet.
    if (healthy && leftovers.length) throw new Error("The database is still in use");
    if (existsSync(this.database)) {
      const kept = join(this.folder, `${backupLabel("before-restore")}.db`);
      copyFileSync(this.database, kept);
      for (const file of leftovers) copyFileSync(file, `${kept}${file.slice(this.database.length)}`);
      const handle = openSync(kept, "r+");
      try { fsyncSync(handle); } finally { closeSync(handle); }
    }
    for (const file of leftovers) rmSync(file);
    this.rename();
    this.removeOld();
  }

  /** An antivirus can hold the file for a moment. */
  private rename(): void {
    for (let attempt = 0; ; attempt++) {
      try { return renameSync(this.candidate, this.database); } catch (error) {
        if (attempt === 20) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
    }
  }

  /** Too many copies is not a failure: the new one is already safe. */
  private removeOld(): void {
    try {
      for (const name of oldBackups(this.list())) for (const suffix of ["", "-wal", "-shm"]) rmSync(join(this.folder, name + suffix), { force: true });
    } catch (error) { console.warn(error); }
  }

  private dropCandidate(): void {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(this.candidate + suffix, { force: true });
  }

  private run<T = null>(task: BackupTask): Promise<T> {
    const work = () => new Promise<T>((resolve, reject) => {
      const worker = new Worker(this.worker, { workerData: task });
      worker.once("message", (message: { value: T; error?: string }) => (message.error ? reject(new Error(message.error)) : resolve(message.value)));
      worker.once("error", reject);
      worker.once("exit", () => reject(new Error("The copy stopped before finishing")));
    });
    const next = this.last.then(work, work);
    this.last = next.catch(() => undefined);
    return next;
  }
}
