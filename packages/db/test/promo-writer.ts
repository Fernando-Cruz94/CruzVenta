import { inCash } from "@cruzventa/core";
import { itemsLeft, refundAmounts, Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Sells with a promotion, changes that promotion and cancels some sales without rest, until the test kills this process.
const store = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const business = (await store.getBusiness())!;
const [product] = await store.listProducts({ limit: 1 });
const [promotion] = await store.prices.promotions();
for (let n = 1; ; n++) {
  const get = 1 + (n % 2);
  await store.prices.savePromotion({ ...promotion!, name: `3x${get}`, buy: 3, get }, promotion!.id);
  const id = crypto.randomUUID();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: crypto.randomUUID(), productId: product!.id, name: "", price: 0, taxId: null, quantity: 3000 }] });
  const sale = await store.sales.complete(id, inCash({ currency: "USD", received: 10_000, changeCurrency: "NIO" }), product!.price * get);
  process.stdout.write(`${id}\n`);
  if (n % 3) continue;
  const items = itemsLeft(sale);
  const refund = crypto.randomUUID();
  await store.refunds.save(refund, id, { kind: "cancel", reason: "mistake", note: "", currency: "NIO", items }, refundAmounts(sale, items, business, "NIO")!.amount);
  process.stdout.write(`${refund}\n`);
}
