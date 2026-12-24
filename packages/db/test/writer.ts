import { NodeSqliteDriver } from "../src/node.ts";

// Keeps saving pairs of rows until the test kills this process.
const driver = new NodeSqliteDriver(process.argv[2]!);
for (let n = 0; ; n++) {
  await driver.batch([
    { sql: `INSERT INTO local_meta (key, value) VALUES (?, 'x')`, params: [`left-${n}`] },
    { sql: `INSERT INTO local_meta (key, value) VALUES (?, 'x')`, params: [`right-${n}`] },
  ]);
  process.stdout.write(`${n}\n`);
}
