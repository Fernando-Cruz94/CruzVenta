import { inCash } from "@cruzventa/core";
import { itemsLeft, refundAmounts, Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Receives goods with a date, sells combos and cancels some without rest, until the test kills this process.
const store = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const business = (await store.getBusiness())!;
const products = await store.listProducts({ limit: 10 });
const combo = products.find((one) => one.comboCount)!;
const part = products.find((one) => one.stock !== null)!;
for (let n = 1; ; n++) {
  await store.stock.move(crypto.randomUUID(), { productId: part.id, kind: "received", reason: null, note: "", quantity: 3000, expires: `2027-01-${String(1 + (n % 28)).padStart(2, "0")}` });
  const id = crypto.randomUUID();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: crypto.randomUUID(), productId: combo.id, name: "", price: 0, taxId: null, quantity: 2000 }] });
  const sale = await store.sales.complete(id, inCash({ currency: "NIO", received: 1_000_000, changeCurrency: "NIO" }), combo.price * 2);
  process.stdout.write(`${id}\n`);
  if (n % 3) continue;
  const refund = crypto.randomUUID();
  await store.refunds.save(refund, id, { kind: "cancel", reason: "mistake", note: "", currency: "NIO", items: itemsLeft(sale) }, refundAmounts(sale, itemsLeft(sale), business, "NIO")!.amount);
  process.stdout.write(`${refund}\n`);
}
