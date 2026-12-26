import { Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Buys in parts, pays, writes expenses and cancels, without rest, until the test kills this process.
const store = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const [product] = await store.listProducts({ limit: 1 });
const [supplier] = await store.bills.suppliers();
const say = (id: string) => process.stdout.write(`${id}\n`);
const drawer = (amount: number, currency = "NIO") => ({ source: "drawer" as const, currency, amount });
for (let n = 1; ; n++) {
  const base = { supplierId: supplier!.id, note: "", document: "", at: new Date().toISOString(), dueDay: null, currency: "USD" };
  const id = crypto.randomUUID();
  await store.bills.savePurchase(id, { ...base, payment: drawer(3660), lines: [{ id: crypto.randomUUID(), productId: product!.id, presentationId: null, quantity: 2000, total: 1000 + n, startStock: false }] });
  say(id);
  const payment = crypto.randomUUID();
  await store.bills.addPayment(payment, id, drawer(200, "USD"));
  say(payment);
  const expense = crypto.randomUUID();
  await store.bills.saveExpense(expense, { ...base, currency: "NIO", category: "power", total: 500, payment: drawer(500) });
  say(expense);
  await store.bills.cancel(n % 2 ? id : expense, true);
}
