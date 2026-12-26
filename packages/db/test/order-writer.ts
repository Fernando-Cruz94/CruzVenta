import { inCash } from "@cruzventa/core";
import { Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Keeps layaways, receives money for them, delivers some and cancels others without rest, until the test kills this process.
const store = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const product = (await store.listProducts({ limit: 1 }))[0]!;
const customer = (await store.customers.list({ limit: 1 }))[0]!;
for (let n = 1; ; n++) {
  const id = crypto.randomUUID();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: crypto.randomUUID(), productId: product.id, name: "", price: 0, taxId: null, quantity: 2000 }] });
  let order = await store.orders.create(id, { kind: "layaway", customerId: customer.id, day: null, place: "", note: "" }, product.price * 2);
  order = await store.orders.receive(crypto.randomUUID(), id, { method: n % 2 ? "cash" : "card", currency: "NIO", amount: 1000, reference: "" });
  if (n % 3 === 0) await store.orders.cancel(id, "");
  else if (n % 3 === 1) await store.orders.deliver(id, inCash({ currency: "NIO", received: 1_000_000, changeCurrency: "NIO" }), order.left);
  process.stdout.write(`${id}\n`);
}
