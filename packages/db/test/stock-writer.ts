import { inCash } from "@cruzventa/core";
import { Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Sells, receives, wastes and counts without rest, until the test kills this process.
const store = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const { sales, stock } = store;
const [product] = await store.listProducts({ limit: 1 });
const [box] = await store.presentations(product!.id);
for (;;) {
  const id = crypto.randomUUID();
  const line = { productId: product!.id, name: "", price: 0, taxId: null };
  await sales.saveOpen({ id, slot: 1, lines: [
    { ...line, id: crypto.randomUUID(), quantity: 3000 }, { ...line, id: crypto.randomUUID(), quantity: 2000, presentationId: box!.id },
  ] });
  await sales.complete(id, inCash({ currency: "NIO", received: 1_000_000, changeCurrency: "NIO" }), product!.price * 3 + box!.price * 2);
  process.stdout.write(`${id}\n`);
  const move = crypto.randomUUID();
  await stock.move(move, { productId: product!.id, kind: "received", reason: null, note: "", quantity: 60_000 });
  process.stdout.write(`${move}\n`);
  await stock.move(crypto.randomUUID(), { productId: product!.id, kind: "house", reason: null, note: "", quantity: 1000 });
  const count = await stock.currentCount() ?? await stock.startCount(crypto.randomUUID(), null, false);
  await stock.countItem(count.id, product!.id, 50_000);
  await stock.finishCount(count.id);
}
