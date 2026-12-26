import { backOptions, itemsLeft, refundAmounts, Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Charges in three ways at once and gives it back to the card, without rest, until the test kills this process.
const store = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const business = (await store.getBusiness())!;
const [product] = await store.listProducts({ limit: 1 });
const total = product!.price * 5;
for (;;) {
  const id = crypto.randomUUID();
  await store.sales.saveOpen({ id, slot: 1, lines: [{ id: crypto.randomUUID(), productId: product!.id, name: "", price: 0, taxId: null, quantity: 5000 }] });
  const sale = await store.sales.complete(id, {
    changeCurrency: "NIO", tenders: [
      { method: "card", currency: "NIO", amount: total - 5000, reference: "0045" }, { method: "transfer", currency: "NIO", amount: 1000, reference: "" },
      { method: "cash", currency: "USD", amount: 200, reference: "" },
    ],
  }, total);
  process.stdout.write(`${id}\n`);
  const [back] = backOptions(sale);
  const amounts = refundAmounts(sale, itemsLeft(sale), business, "NIO", back)!;
  const refund = crypto.randomUUID();
  await store.refunds.save(refund, id, { kind: "cancel", reason: "mistake", note: "", currency: "NIO", back, items: [] }, amounts.amount, amounts.back!.amount);
  process.stdout.write(`${refund}\n`);
}
