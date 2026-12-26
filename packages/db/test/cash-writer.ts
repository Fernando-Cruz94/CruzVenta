import { inCash } from "@cruzventa/core";
import { Store } from "../src/index.ts";
import { NodeSqliteDriver } from "../src/node.ts";

// Works through whole shifts, without rest, until the test kills this process.
const { cash, sales } = await Store.open(new NodeSqliteDriver(process.argv[2]!));
const say = (id: string) => process.stdout.write(`${id}\n`);
for (;;) {
  const shift = (await cash.current()) ?? await cash.open(crypto.randomUUID(), [{ currency: "NIO", amount: 100 }, { currency: "USD", amount: 5 }]);
  for (let n = 0; n < 3; n++) {
    const id = crypto.randomUUID();
    await sales.saveOpen({ id, slot: 1, lines: [{ id: crypto.randomUUID(), productId: null, name: "x", price: 100, taxId: null, quantity: 1000 }] });
    await sales.complete(id, inCash({ currency: "USD", received: 100, changeCurrency: "NIO" }), 100);
    say(id);
    const move = crypto.randomUUID();
    await cash.move(move, { kind: "out", reason: "owner", currency: "NIO", amount: 7, note: "" });
    say(move);
    await cash.exchange(crypto.randomUUID(), { currency: "USD", amount: 1 }, { currency: "NIO", amount: 36 });
  }
  await cash.close(shift.id, ["NIO", "USD"].map((currency) => ({ currency, pieces: [{ value: 100, quantity: 2 }], other: 3 })), "");
  say(shift.id);
}
