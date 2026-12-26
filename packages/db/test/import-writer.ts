import type { ProductRow } from "@cruzventa/core";
import { Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Imports files of 300 products without rest, until the test kills this process.
const store = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const run = crypto.randomUUID().slice(0, 8);
for (let n = 1; ; n++) {
  const rows = Array.from({ length: 300 }, (_, i): ProductRow => ({
    row: i + 2, name: `Producto ${run}-${n}-${i}`, code: `${run}-${n}-${i}`, category: `Categoría ${run} ${n}`, price: 100 + i, cost: 50, tax: null, unit: null, stock: 1000 * (i + 1), badStock: null, minStock: null, problem: null,
  }));
  const id = crypto.randomUUID();
  await store.products.save(id, rows);
  process.stdout.write(`${id}\n`);
}
