import { inCash } from "@cruzventa/core";
import { itemsLeft, refundAmounts, Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Sells with a discount, returns a part and cancels without rest, until the test kills this process.
const store = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const business = (await store.getBusiness())!;
const [product] = await store.listProducts({ limit: 1 });
const gross = product!.price * 3;
for (;;) {
  const id = crypto.randomUUID();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: crypto.randomUUID(), productId: product!.id, name: "", price: 0, taxId: null, quantity: 3000 }] });
  await store.sales.setDiscount(id, { kind: "percent", value: 10_000 }, gross);
  let sale = await store.sales.complete(id, inCash({ currency: "USD", received: 10_000, changeCurrency: "NIO" }), gross - Math.round(gross / 10));
  process.stdout.write(`${id}\n`);
  for (const kind of ["return", "cancel"] as const) {
    const items = kind === "cancel" ? itemsLeft(sale) : [{ lineId: sale.lines[0]!.id, quantity: 1000, damaged: true }];
    const currency = kind === "cancel" ? "NIO" : "USD";
    const refund = crypto.randomUUID();
    sale = await store.refunds.save(refund, id, { kind, reason: "mistake", note: "", currency, items }, refundAmounts(sale, items, business, currency)!.amount);
    process.stdout.write(`${refund}\n`);
  }
}
