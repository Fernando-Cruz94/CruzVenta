import { inCash } from "@cruzventa/core";
import { Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Keeps charging sales until the test kills this process.
const store = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const [product] = await store.listProducts({ limit: 1 });
for (;;) {
  const id = crypto.randomUUID();
  const line = { productId: product!.id, name: "", price: 0, taxId: null };
  await store.sales.saveOpen({ id, slot: 1, lines: [1, 2, 3].map((n) => ({ ...line, id: crypto.randomUUID(), quantity: n * 1000 })) });
  await store.sales.complete(id, inCash({ currency: "USD", received: 1000, changeCurrency: "NIO" }), product!.price * 6);
  process.stdout.write(`${id}\n`);
}
