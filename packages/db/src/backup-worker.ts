import { createHash } from "node:crypto";
import { closeSync, copyFileSync, createReadStream, fsyncSync, openSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { prepareBackup, verifyBackup } from "./backups.ts";
import { NodeSqliteDriver } from "./node.ts";

// Copies run here, away from the program, so selling never waits for them.
export type BackupTask =
  | { kind: "copy"; source: string; target: string }
  | { kind: "export"; source: string; target: string; temporary: string }
  | { kind: "prepare"; source: string; target: string };

/** Makes sure the file is really on the disk, not only on its way. */
function flush(path: string): void {
  const file = openSync(path, "r+");
  try { fsyncSync(file); } finally { closeSync(file); }
}
async function hash(path: string): Promise<string> {
  const sum = createHash("sha256");
  for await (const chunk of createReadStream(path)) sum.update(chunk as Buffer);
  return sum.digest("hex");
}
async function copyDatabase(source: string, target: string): Promise<void> {
  rmSync(target, { force: true });
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("VACUUM INTO ?").run(target);
  } finally { db.close(); }
  const copy = new NodeSqliteDriver(target, { readOnly: true });
  try { await verifyBackup(copy); } finally { copy.close(); }
  flush(target);
}

async function run(task: BackupTask): Promise<unknown> {
  const { source, target } = task;
  if (task.kind === "prepare") {
    rmSync(target, { force: true });
    copyFileSync(source, target);
    let driver: NodeSqliteDriver;
    try { driver = new NodeSqliteDriver(target); } catch { return { status: "invalid" }; }
    let result;
    try { result = await prepareBackup(driver); } finally { driver.close(); }
    if (result.status === "ready") flush(target);
    return result;
  }
  const partial = `${target}.partial`;
  try {
    if (task.kind === "copy") {
      await copyDatabase(source, partial);
    } else {
      await copyDatabase(source, task.temporary);
      copyFileSync(task.temporary, partial);
      flush(partial);
      if ((await hash(partial)) !== (await hash(task.temporary))) throw new Error("The copy does not match");
    }
    renameSync(partial, target);
  } finally {
    rmSync(partial, { force: true });
    if (task.kind === "export") rmSync(task.temporary, { force: true });
  }
  return null;
}

run(workerData as BackupTask).then(
  (value) => parentPort!.postMessage({ value }),
  (error: unknown) => parentPort!.postMessage({ error: String(error) }));
