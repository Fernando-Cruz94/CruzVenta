import type { SqlDriver, Statement } from "./driver.ts";
import { settleExpirySql } from "./rows.ts";

const audit = `created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, device_id TEXT NOT NULL`;

const stamps = `created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL`;

/** Append only. A released migration must never be edited. */
export const MIGRATIONS: readonly (readonly string[])[] = [
  [
    `CREATE TABLE local_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `CREATE TABLE business (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL,
      base_currency TEXT NOT NULL, second_currency TEXT, exchange_rate INTEGER,
      number_format TEXT NOT NULL, prices_include_tax INTEGER NOT NULL CHECK (prices_include_tax IN (0, 1)),
      ${audit},
      CHECK (second_currency IS NULL OR (exchange_rate IS NOT NULL AND exchange_rate > 0)))`,
    `CREATE TABLE taxes (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, rate INTEGER NOT NULL CHECK (rate BETWEEN 0 AND 100000), ${audit})`,
    `CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, ${audit})`,
    `CREATE TABLE products (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, name_search TEXT NOT NULL, code TEXT,
      category_id TEXT REFERENCES categories (id), tax_id TEXT REFERENCES taxes (id),
      cost INTEGER NOT NULL CHECK (cost >= 0), price INTEGER NOT NULL CHECK (price >= 0), ${audit})`,
    `CREATE UNIQUE INDEX products_code ON products (code) WHERE code IS NOT NULL AND deleted_at IS NULL`,
    `CREATE INDEX products_name ON products (name_search, id) WHERE deleted_at IS NULL`,
    `CREATE TABLE product_photos (
      product_id TEXT PRIMARY KEY REFERENCES products (id), data TEXT NOT NULL, version TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL)`,
  ],
  [
    `ALTER TABLE business ADD COLUMN cash_rounding INTEGER NOT NULL DEFAULT 0 CHECK (cash_rounding >= 0)`,
    // Catalog lines keep only the product, so an open sale always shows its current price.
    `CREATE TABLE open_sales (id TEXT PRIMARY KEY, slot INTEGER NOT NULL, ${stamps})`,
    `CREATE TABLE open_sale_lines (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES open_sales (id), position INTEGER NOT NULL,
      product_id TEXT REFERENCES products (id), name TEXT, price INTEGER CHECK (price > 0), tax_id TEXT REFERENCES taxes (id),
      quantity INTEGER NOT NULL CHECK (quantity > 0), ${stamps},
      CHECK (product_id IS NOT NULL OR (name IS NOT NULL AND price IS NOT NULL)))`,
    `CREATE INDEX open_sale_lines_sale ON open_sale_lines (sale_id, position)`,
    // rounding = received - change - total, all in the main currency of that moment.
    `CREATE TABLE sales (
      id TEXT PRIMARY KEY, number INTEGER NOT NULL, base_currency TEXT NOT NULL, second_currency TEXT, exchange_rate INTEGER,
      prices_include_tax INTEGER NOT NULL CHECK (prices_include_tax IN (0, 1)),
      total INTEGER NOT NULL CHECK (total >= 0), tax INTEGER NOT NULL CHECK (tax >= 0), rounding INTEGER NOT NULL, ${stamps},
      UNIQUE (device_id, number))`,
    `CREATE INDEX sales_newest ON sales (created_at, number)`,
    `CREATE TABLE sale_lines (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales (id), position INTEGER NOT NULL,
      product_id TEXT REFERENCES products (id), name TEXT NOT NULL, price INTEGER NOT NULL CHECK (price >= 0), cost INTEGER,
      quantity INTEGER NOT NULL CHECK (quantity > 0), tax_name TEXT, tax_rate INTEGER NOT NULL,
      tax INTEGER NOT NULL CHECK (tax >= 0), total INTEGER NOT NULL CHECK (total >= 0), ${stamps})`,
    `CREATE INDEX sale_lines_sale ON sale_lines (sale_id, position)`,
    // The drawer holds, per currency, what was received minus the change.
    `CREATE TABLE payments (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales (id), kind TEXT NOT NULL CHECK (kind IN ('received', 'change')),
      method TEXT NOT NULL, currency TEXT NOT NULL, exchange_rate INTEGER NOT NULL CHECK (exchange_rate > 0),
      amount INTEGER NOT NULL CHECK (amount >= 0), base_amount INTEGER NOT NULL CHECK (base_amount >= 0), ${stamps})`,
    `CREATE INDEX payments_sale ON payments (sale_id)`,
    `CREATE TRIGGER open_sales_not_finished BEFORE INSERT ON open_sales WHEN EXISTS (SELECT 1 FROM sales WHERE id = NEW.id)
      BEGIN SELECT RAISE(ABORT, 'This sale is already finished'); END`,
    ...["sales", "sale_lines", "payments"].flatMap((table) => ["UPDATE", "DELETE"].map((action) =>
      `CREATE TRIGGER ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table}
        BEGIN SELECT RAISE(ABORT, 'A finished sale cannot change'); END`)),
  ],
  [
    // A shift is open until it has a closing. Nothing here is ever changed or removed.
    `CREATE TABLE shifts (id TEXT PRIMARY KEY, number INTEGER NOT NULL, ${stamps}, UNIQUE (device_id, number))`,
    `CREATE INDEX shifts_newest ON shifts (created_at, number)`,
    `CREATE TABLE shift_closings (shift_id TEXT PRIMARY KEY REFERENCES shifts (id), note TEXT NOT NULL, ${stamps})`,
    `CREATE TABLE cash_movements (
      id TEXT PRIMARY KEY, shift_id TEXT NOT NULL REFERENCES shifts (id), kind TEXT NOT NULL CHECK (kind IN ('opening', 'in', 'out')),
      reason TEXT NOT NULL, note TEXT NOT NULL, exchange_id TEXT, currency TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0 OR (amount = 0 AND kind = 'opening')), ${stamps})`,
    `CREATE INDEX cash_movements_shift ON cash_movements (shift_id)`,
    `CREATE TABLE shift_counts (
      shift_id TEXT NOT NULL REFERENCES shifts (id), currency TEXT NOT NULL, expected INTEGER NOT NULL,
      counted INTEGER NOT NULL CHECK (counted >= 0), other INTEGER NOT NULL CHECK (other >= 0), ${stamps}, PRIMARY KEY (shift_id, currency))`,
    `CREATE TABLE shift_count_pieces (
      shift_id TEXT NOT NULL, currency TEXT NOT NULL, value INTEGER NOT NULL CHECK (value > 0), quantity INTEGER NOT NULL CHECK (quantity > 0),
      ${stamps}, PRIMARY KEY (shift_id, currency, value), FOREIGN KEY (shift_id, currency) REFERENCES shift_counts (shift_id, currency))`,
    // Empty only in sales made before shifts existed.
    `ALTER TABLE sales ADD COLUMN shift_id TEXT REFERENCES shifts (id)`,
    `CREATE INDEX sales_shift ON sales (shift_id)`,
    // Every coin that went in or out of the drawer, with its sign.
    `CREATE VIEW drawer AS
      SELECT shift_id, kind, currency, CASE kind WHEN 'out' THEN -amount ELSE amount END AS amount FROM cash_movements
      UNION ALL
      SELECT s.shift_id, 'sale', p.currency, CASE p.kind WHEN 'received' THEN p.amount ELSE -p.amount END
        FROM sales s JOIN payments p ON p.sale_id = s.id WHERE p.method = 'cash' AND s.shift_id IS NOT NULL`,
    `CREATE TRIGGER shifts_one_open BEFORE INSERT ON shifts
      WHEN EXISTS (SELECT 1 FROM shifts s WHERE s.device_id = NEW.device_id AND NOT EXISTS (SELECT 1 FROM shift_closings c WHERE c.shift_id = s.id))
      BEGIN SELECT RAISE(ABORT, 'A shift is already open'); END`,
    ...["sales", "cash_movements", "shift_counts", "shift_count_pieces"].map((table) => `CREATE TRIGGER ${table}_open_shift BEFORE INSERT ON ${table}
      WHEN NEW.shift_id IS NULL OR EXISTS (SELECT 1 FROM shift_closings WHERE shift_id = NEW.shift_id)
      BEGIN SELECT RAISE(ABORT, 'There is no open shift'); END`),
    `CREATE TRIGGER shift_closings_counted BEFORE INSERT ON shift_closings
      WHEN EXISTS (SELECT 1 FROM drawer d WHERE d.shift_id = NEW.shift_id
        AND NOT EXISTS (SELECT 1 FROM shift_counts c WHERE c.shift_id = d.shift_id AND c.currency = d.currency))
      BEGIN SELECT RAISE(ABORT, 'A currency was not counted'); END`,
    ...["shifts", "shift_closings", "cash_movements", "shift_counts", "shift_count_pieces"].flatMap((table) => ["UPDATE", "DELETE"].map((action) =>
      `CREATE TRIGGER ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table}
        BEGIN SELECT RAISE(ABORT, 'Cash records cannot change'); END`)),
  ],
  [
    `ALTER TABLE products ADD COLUMN unit TEXT NOT NULL DEFAULT 'unit'`,
    `ALTER TABLE products ADD COLUMN tracked INTEGER NOT NULL DEFAULT 0 CHECK (tracked IN (0, 1))`,
    `ALTER TABLE products ADD COLUMN min_stock INTEGER CHECK (min_stock >= 0)`,
    // Other ways to sell the same product. "units" is how much of it each one holds.
    `CREATE TABLE product_presentations (
      id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products (id), position INTEGER NOT NULL, name TEXT NOT NULL,
      units INTEGER NOT NULL CHECK (units > 0), price INTEGER NOT NULL CHECK (price >= 0), code TEXT, ${audit})`,
    `CREATE INDEX product_presentations_product ON product_presentations (product_id, position) WHERE deleted_at IS NULL`,
    `CREATE UNIQUE INDEX product_presentations_code ON product_presentations (code) WHERE code IS NOT NULL AND deleted_at IS NULL`,
    `ALTER TABLE open_sale_lines ADD COLUMN presentation_id TEXT REFERENCES product_presentations (id)`,
    `ALTER TABLE sale_lines ADD COLUMN presentation_id TEXT REFERENCES product_presentations (id)`,
    `ALTER TABLE sale_lines ADD COLUMN presentation_name TEXT`,
    // How much of the product was sold, whatever the presentation. Empty in older sales.
    `ALTER TABLE sale_lines ADD COLUMN stock_quantity INTEGER`,
    // While finished_at is empty the count can be paused and changed.
    `CREATE TABLE stock_counts (
      id TEXT PRIMARY KEY, category_id TEXT REFERENCES categories (id), include_new INTEGER NOT NULL CHECK (include_new IN (0, 1)),
      finished_at TEXT, ${stamps})`,
    `CREATE UNIQUE INDEX stock_counts_one_open ON stock_counts (device_id) WHERE finished_at IS NULL`,
    // "expected" is the stock at the moment of counting, so sales made later do not look like differences.
    `CREATE TABLE stock_count_items (
      count_id TEXT NOT NULL REFERENCES stock_counts (id), product_id TEXT NOT NULL REFERENCES products (id),
      counted INTEGER NOT NULL CHECK (counted >= 0), expected INTEGER NOT NULL, ${stamps}, PRIMARY KEY (count_id, product_id))`,
    // The stock of a product is the sum of these rows. Nothing here is ever changed or removed.
    `CREATE TABLE stock_movements (
      id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products (id), kind TEXT NOT NULL, reason TEXT, note TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity <> 0 OR kind = 'initial'), cost INTEGER, currency TEXT NOT NULL,
      sale_line_id TEXT UNIQUE REFERENCES sale_lines (id), count_id TEXT REFERENCES stock_counts (id), ${stamps},
      UNIQUE (count_id, product_id), CHECK ((kind = 'sale') = (sale_line_id IS NOT NULL)), CHECK ((kind = 'count') = (count_id IS NOT NULL)))`,
    `CREATE INDEX stock_movements_product ON stock_movements (product_id, created_at, quantity)`,
    `CREATE INDEX stock_movements_newest ON stock_movements (created_at) WHERE kind <> 'sale'`,
    ...["UPDATE", "DELETE"].map((action) => `CREATE TRIGGER stock_movements_no_${action.toLowerCase()} BEFORE ${action} ON stock_movements
      BEGIN SELECT RAISE(ABORT, 'Stock movements cannot change'); END`),
    `CREATE TRIGGER stock_movements_open_count BEFORE INSERT ON stock_movements
      WHEN EXISTS (SELECT 1 FROM stock_counts WHERE id = NEW.count_id AND finished_at IS NOT NULL)
      BEGIN SELECT RAISE(ABORT, 'This count is already finished'); END`,
    ...["UPDATE", "DELETE"].map((action) => `CREATE TRIGGER stock_counts_finished_${action.toLowerCase()} BEFORE ${action} ON stock_counts
      WHEN OLD.finished_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'This count is already finished'); END`),
    ...["INSERT", "UPDATE", "DELETE"].map((action) => `CREATE TRIGGER stock_count_items_${action.toLowerCase()} BEFORE ${action} ON stock_count_items
      WHEN EXISTS (SELECT 1 FROM stock_counts WHERE id = ${action === "INSERT" ? "NEW" : "OLD"}.count_id AND finished_at IS NOT NULL)
      BEGIN SELECT RAISE(ABORT, 'This count is already finished'); END`),
  ],
  [
    // The PIN decides who uses the program. It does not encrypt anything.
    `CREATE TABLE users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner', 'cashier')), permissions TEXT NOT NULL,
      pin_salt TEXT NOT NULL, pin_hash TEXT NOT NULL, pin_rounds INTEGER NOT NULL, ${audit})`,
    `CREATE TABLE access (
      id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)), lock_minutes INTEGER NOT NULL CHECK (lock_minutes >= 0),
      code_salt TEXT NOT NULL, code_hash TEXT NOT NULL, code_rounds INTEGER NOT NULL, ${stamps})`,
    // Who did what. It is saved together with what was done. "subject_id" is the sale, the shift or the movement.
    `CREATE TABLE activity (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT REFERENCES users (id), approved_by TEXT REFERENCES users (id),
      subject_id TEXT, detail TEXT NOT NULL, ${stamps})`,
    `CREATE INDEX activity_newest ON activity (created_at)`,
    `CREATE INDEX activity_important ON activity (created_at) WHERE kind <> 'sale'`,
    `CREATE INDEX activity_user ON activity (user_id, created_at)`,
    `CREATE INDEX activity_subject ON activity (subject_id)`,
    ...["kind TEXT CHECK (discount_kind IN ('amount', 'percent'))", "value INTEGER CHECK (discount_value > 0)", "gross INTEGER", "user TEXT", "approver TEXT"]
      .map((column) => `ALTER TABLE open_sales ADD COLUMN discount_${column}`),
    // Totals are what the customer pays, so without the discount they were total + discount.
    `ALTER TABLE sales ADD COLUMN discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0)`,
    `ALTER TABLE sale_lines ADD COLUMN discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0)`,
    // Undoing a sale, or part of it, is a new record. The sale stays as it was.
    `CREATE TABLE refunds (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales (id), shift_id TEXT NOT NULL REFERENCES shifts (id),
      kind TEXT NOT NULL CHECK (kind IN ('cancel', 'return')), reason TEXT NOT NULL, note TEXT NOT NULL,
      total INTEGER NOT NULL CHECK (total >= 0), tax INTEGER NOT NULL CHECK (tax >= 0),
      method TEXT NOT NULL, currency TEXT NOT NULL, exchange_rate INTEGER NOT NULL CHECK (exchange_rate > 0),
      amount INTEGER NOT NULL CHECK (amount >= 0), base_amount INTEGER NOT NULL CHECK (base_amount >= 0), ${stamps})`,
    `CREATE INDEX refunds_sale ON refunds (sale_id)`,
    `CREATE INDEX refunds_shift ON refunds (shift_id)`,
    `CREATE TABLE refund_lines (
      id TEXT PRIMARY KEY, refund_id TEXT NOT NULL REFERENCES refunds (id), sale_line_id TEXT NOT NULL REFERENCES sale_lines (id),
      quantity INTEGER NOT NULL CHECK (quantity > 0), total INTEGER NOT NULL CHECK (total >= 0), tax INTEGER NOT NULL CHECK (tax >= 0),
      damaged INTEGER NOT NULL CHECK (damaged IN (0, 1)), ${stamps}, UNIQUE (refund_id, sale_line_id))`,
    `CREATE INDEX refund_lines_line ON refund_lines (sale_line_id)`,
    `CREATE TRIGGER refunds_open_shift BEFORE INSERT ON refunds
      WHEN EXISTS (SELECT 1 FROM shift_closings WHERE shift_id = NEW.shift_id) BEGIN SELECT RAISE(ABORT, 'There is no open shift'); END`,
    `CREATE TRIGGER refunds_once BEFORE INSERT ON refunds
      WHEN EXISTS (SELECT 1 FROM refunds WHERE sale_id = NEW.sale_id AND kind = 'cancel') BEGIN SELECT RAISE(ABORT, 'This sale is already cancelled'); END`,
    `CREATE TRIGGER refund_lines_not_more BEFORE INSERT ON refund_lines
      WHEN NEW.quantity + (SELECT COALESCE(SUM(quantity), 0) FROM refund_lines WHERE sale_line_id = NEW.sale_line_id)
          > (SELECT quantity FROM sale_lines WHERE id = NEW.sale_line_id)
        OR (SELECT sale_id FROM sale_lines WHERE id = NEW.sale_line_id) <> (SELECT sale_id FROM refunds WHERE id = NEW.refund_id)
      BEGIN SELECT RAISE(ABORT, 'More than what was sold'); END`,
    ...["activity", "refunds", "refund_lines"].flatMap((table) => ["UPDATE", "DELETE"].map((action) =>
      `CREATE TRIGGER ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table} BEGIN SELECT RAISE(ABORT, 'This record cannot change'); END`)),
    // What comes back damaged goes in and out again, so both things stay in the history.
    `ALTER TABLE stock_movements ADD COLUMN refund_line_id TEXT REFERENCES refund_lines (id)`,
    `CREATE UNIQUE INDEX stock_movements_refund ON stock_movements (refund_line_id, kind) WHERE refund_line_id IS NOT NULL`,
    `DROP VIEW drawer`,
    `CREATE VIEW drawer AS
      SELECT shift_id, kind, currency, CASE kind WHEN 'out' THEN -amount ELSE amount END AS amount FROM cash_movements
      UNION ALL
      SELECT s.shift_id, 'sale', p.currency, CASE p.kind WHEN 'received' THEN p.amount ELSE -p.amount END
        FROM sales s JOIN payments p ON p.sale_id = s.id WHERE p.method = 'cash' AND s.shift_id IS NOT NULL
      UNION ALL
      SELECT shift_id, 'refund', currency, -amount FROM refunds WHERE method = 'cash'`,
  ],
  [
    // Cards and transfers are only written down. The drawer keeps counting cash alone.
    `ALTER TABLE payments ADD COLUMN reference TEXT NOT NULL DEFAULT ''`,
    `CREATE TRIGGER payments_change_in_cash BEFORE INSERT ON payments WHEN NEW.kind = 'change' AND NEW.method <> 'cash'
      BEGIN SELECT RAISE(ABORT, 'Change is always cash'); END`,
    // The part that went back to the card or the account. The other columns are the cash, which can be zero.
    `ALTER TABLE refunds ADD COLUMN back_method TEXT CHECK (back_method IN ('card', 'transfer'))`,
    `ALTER TABLE refunds ADD COLUMN back_currency TEXT`,
    `ALTER TABLE refunds ADD COLUMN back_amount INTEGER NOT NULL DEFAULT 0 CHECK (back_amount >= 0 AND (back_amount = 0) = (back_method IS NULL) AND (back_method IS NULL) = (back_currency IS NULL))`,
    `ALTER TABLE refunds ADD COLUMN back_base INTEGER NOT NULL DEFAULT 0 CHECK (back_base >= 0 AND (back_amount > 0 OR back_base = 0))`,
    `CREATE TRIGGER refunds_back_not_more BEFORE INSERT ON refunds
      WHEN NEW.back_method IS NOT NULL AND NEW.back_amount + (SELECT COALESCE(SUM(back_amount), 0) FROM refunds
          WHERE sale_id = NEW.sale_id AND back_method = NEW.back_method AND back_currency = NEW.back_currency)
        > (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE sale_id = NEW.sale_id AND kind = 'received' AND method = NEW.back_method AND currency = NEW.back_currency)
      BEGIN SELECT RAISE(ABORT, 'More than what was paid that way'); END`,
    `CREATE INDEX refunds_newest ON refunds (created_at)`,
    `ALTER TABLE business ADD COLUMN ticket_message TEXT NOT NULL DEFAULT ''`,
  ],
  [
    `CREATE TABLE suppliers (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_search TEXT NOT NULL, phone TEXT NOT NULL, notes TEXT NOT NULL, ${audit})`,
    `CREATE TABLE expense_categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, ${audit})`,
    // What the shop has to pay. "at" is when it happened, which can be before it was written down.
    `CREATE TABLE bills (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('purchase', 'expense')), supplier_id TEXT REFERENCES suppliers (id),
      category TEXT, note TEXT NOT NULL, document TEXT NOT NULL, at TEXT NOT NULL, due_day TEXT,
      currency TEXT NOT NULL, exchange_rate INTEGER NOT NULL CHECK (exchange_rate > 0), total INTEGER NOT NULL CHECK (total >= 0),
      base_currency TEXT NOT NULL, base_total INTEGER NOT NULL CHECK (base_total >= 0), ${stamps}, CHECK ((kind = 'expense') = (category IS NOT NULL)))`,
    `CREATE INDEX bills_newest ON bills (kind, at)`,
    `CREATE INDEX bills_supplier ON bills (supplier_id)`,
    // "cost" is what one unit of the product cost, in the main currency. Empty for a gift.
    `CREATE TABLE purchase_lines (
      id TEXT PRIMARY KEY, bill_id TEXT NOT NULL REFERENCES bills (id), position INTEGER NOT NULL, product_id TEXT NOT NULL REFERENCES products (id),
      name TEXT NOT NULL, presentation_id TEXT REFERENCES product_presentations (id), presentation_name TEXT,
      quantity INTEGER NOT NULL CHECK (quantity > 0), stock_quantity INTEGER NOT NULL CHECK (stock_quantity > 0),
      total INTEGER NOT NULL CHECK (total >= 0), cost_before INTEGER NOT NULL, cost INTEGER CHECK (cost > 0), ${stamps})`,
    `CREATE INDEX purchase_lines_bill ON purchase_lines (bill_id, position)`,
    `CREATE INDEX purchase_lines_product ON purchase_lines (product_id)`,
    // "settled" is how much of the bill it covers, in the currency of the bill. The rest is owed.
    `CREATE TABLE bill_payments (
      id TEXT PRIMARY KEY, bill_id TEXT NOT NULL REFERENCES bills (id), source TEXT NOT NULL CHECK (source IN ('drawer', 'other')),
      movement_id TEXT UNIQUE REFERENCES cash_movements (id), currency TEXT NOT NULL, exchange_rate INTEGER NOT NULL CHECK (exchange_rate > 0),
      amount INTEGER NOT NULL CHECK (amount > 0), settled INTEGER NOT NULL CHECK (settled > 0), ${stamps}, CHECK ((source = 'drawer') = (movement_id IS NOT NULL)))`,
    `CREATE INDEX bill_payments_bill ON bill_payments (bill_id)`,
    // Undoing is a new record. The movement is there when the money went back to the drawer.
    `CREATE TABLE bill_payment_voids (payment_id TEXT PRIMARY KEY REFERENCES bill_payments (id), movement_id TEXT UNIQUE REFERENCES cash_movements (id), ${stamps})`,
    `CREATE TABLE bill_cancellations (bill_id TEXT PRIMARY KEY REFERENCES bills (id), note TEXT NOT NULL, ${stamps})`,
    `CREATE VIEW bill_state AS SELECT b.id, c.bill_id IS NOT NULL AS cancelled,
      IIF(c.bill_id IS NOT NULL, 0, b.total - (SELECT COALESCE(SUM(p.settled), 0) FROM bill_payments p
        WHERE p.bill_id = b.id AND NOT EXISTS (SELECT 1 FROM bill_payment_voids v WHERE v.payment_id = p.id))) AS owed
      FROM bills b LEFT JOIN bill_cancellations c ON c.bill_id = b.id`,
    `CREATE TRIGGER bill_payments_not_more BEFORE INSERT ON bill_payments
      WHEN EXISTS (SELECT 1 FROM bill_state s WHERE s.id = NEW.bill_id AND (s.cancelled OR NEW.settled > s.owed))
      BEGIN SELECT RAISE(ABORT, 'More than what is owed'); END`,
    `CREATE TRIGGER bill_cancellations_undone BEFORE INSERT ON bill_cancellations
      WHEN EXISTS (SELECT 1 FROM bill_payments p WHERE p.bill_id = NEW.bill_id AND NOT EXISTS (SELECT 1 FROM bill_payment_voids v WHERE v.payment_id = p.id))
      BEGIN SELECT RAISE(ABORT, 'It still has payments'); END`,
    ...["bills", "purchase_lines", "bill_payments", "bill_payment_voids", "bill_cancellations"].flatMap((table) => ["UPDATE", "DELETE"].map((action) =>
      `CREATE TRIGGER ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table} BEGIN SELECT RAISE(ABORT, 'This record cannot change'); END`)),
    // Something to remember every month. "since" is the first month it counts for.
    `CREATE TABLE recurring_expenses (
      id TEXT PRIMARY KEY, supplier_id TEXT REFERENCES suppliers (id), category TEXT NOT NULL, note TEXT NOT NULL, currency TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0), day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 31), since TEXT NOT NULL, ${audit})`,
    // Months already answered. Without a bill, that month there was nothing to pay.
    `CREATE TABLE recurring_done (
      recurring_id TEXT NOT NULL REFERENCES recurring_expenses (id), month TEXT NOT NULL, bill_id TEXT UNIQUE REFERENCES bills (id), ${stamps}, PRIMARY KEY (recurring_id, month))`,
    `ALTER TABLE stock_movements ADD COLUMN purchase_line_id TEXT REFERENCES purchase_lines (id)`,
    `CREATE UNIQUE INDEX stock_movements_purchase ON stock_movements (purchase_line_id, kind) WHERE purchase_line_id IS NOT NULL`,
    // Money taken out for the shop was already an expense. It keeps the id of its movement.
    `INSERT INTO bills (id, kind, category, note, document, at, currency, exchange_rate, total, base_currency, base_total, created_at, updated_at, device_id)
      SELECT m.id, 'expense', 'other', m.note, '', m.created_at, m.currency, IIF(m.currency = b.base_currency, 1000000, b.exchange_rate), m.amount, b.base_currency,
        IIF(m.currency = b.base_currency, m.amount, (m.amount * b.exchange_rate * IIF(b.base_currency IN ('CLP', 'PYG'), 1, 100) + 500000 * IIF(m.currency IN ('CLP', 'PYG'), 1, 100))
          / (1000000 * IIF(m.currency IN ('CLP', 'PYG'), 1, 100))), m.created_at, m.updated_at, m.device_id
      FROM cash_movements m JOIN business b ON b.deleted_at IS NULL WHERE m.kind = 'out' AND m.reason = 'expense' AND m.currency IN (b.base_currency, b.second_currency)`,
    `INSERT INTO bill_payments (id, bill_id, source, movement_id, currency, exchange_rate, amount, settled, created_at, updated_at, device_id)
      SELECT b.id, b.id, 'drawer', b.id, b.currency, b.exchange_rate, b.total, b.total, b.created_at, b.updated_at, b.device_id FROM bills b`,
  ],
  [
    `CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_search TEXT NOT NULL, phone TEXT NOT NULL, phone_digits TEXT NOT NULL, notes TEXT NOT NULL, ${audit})`,
    ...["open_sales", "sales"].flatMap((table) => [
      `ALTER TABLE ${table} ADD COLUMN customer_id TEXT REFERENCES customers (id)`,
      `ALTER TABLE ${table} ADD COLUMN note TEXT NOT NULL DEFAULT ''`,
    ]),
    `CREATE INDEX sales_customer ON sales (customer_id, created_at) WHERE customer_id IS NOT NULL`,
  ],
  // 9: how the program looks in each business, and the parts it does not use.
  [
    `ALTER TABLE business ADD COLUMN logo TEXT`,
    `ALTER TABLE business ADD COLUMN color TEXT NOT NULL DEFAULT 'navy'`,
    `ALTER TABLE business ADD COLUMN modules_off TEXT NOT NULL DEFAULT ''`,
  ],
  // 10: other prices. What was charged stays in the sale, so changing these never touches the past.
  [
    `CREATE TABLE price_lists (id TEXT PRIMARY KEY, name TEXT NOT NULL, percent INTEGER NOT NULL CHECK (percent BETWEEN 0 AND 100000), ${audit})`,
    `CREATE TABLE list_prices (
      id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES price_lists (id), product_id TEXT NOT NULL REFERENCES products (id),
      presentation_id TEXT REFERENCES product_presentations (id), price INTEGER NOT NULL CHECK (price >= 0), ${stamps})`,
    `CREATE UNIQUE INDEX list_prices_one ON list_prices (product_id, list_id, COALESCE(presentation_id, ''))`,
    `CREATE TABLE quantity_prices (
      id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products (id), min_quantity INTEGER NOT NULL CHECK (min_quantity > 0),
      price INTEGER NOT NULL CHECK (price >= 0), ${stamps}, UNIQUE (product_id, min_quantity))`,
    `CREATE TABLE promotions (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('off', 'bundle', 'gift', 'total')),
      value_kind TEXT NOT NULL CHECK (value_kind IN ('percent', 'amount')), value INTEGER NOT NULL CHECK (value >= 0),
      buy INTEGER NOT NULL, get_units INTEGER NOT NULL, scope TEXT NOT NULL CHECK (scope IN ('all', 'category', 'products')),
      category_id TEXT REFERENCES categories (id), reward_product_id TEXT REFERENCES products (id), reward_presentation_id TEXT REFERENCES product_presentations (id),
      min_total INTEGER NOT NULL CHECK (min_total >= 0), from_day TEXT, to_day TEXT, days TEXT NOT NULL, active INTEGER NOT NULL CHECK (active IN (0, 1)), ${audit})`,
    `CREATE TABLE promotion_items (
      id TEXT PRIMARY KEY, promotion_id TEXT NOT NULL REFERENCES promotions (id), position INTEGER NOT NULL,
      product_id TEXT NOT NULL REFERENCES products (id), presentation_id TEXT REFERENCES product_presentations (id), ${stamps})`,
    `CREATE INDEX promotion_items_promotion ON promotion_items (promotion_id, position)`,
    `ALTER TABLE customers ADD COLUMN price_list_id TEXT REFERENCES price_lists (id)`,
    `ALTER TABLE open_sales ADD COLUMN price_list_id TEXT REFERENCES price_lists (id)`,
    // The name of the list as it was. "promoted" is the part of the discount that came from promotions.
    `ALTER TABLE sales ADD COLUMN price_list TEXT`,
    `ALTER TABLE sales ADD COLUMN promoted INTEGER NOT NULL DEFAULT 0 CHECK (promoted >= 0)`,
    `ALTER TABLE sale_lines ADD COLUMN regular_price INTEGER`,
    // Without a line it was for the whole sale.
    `CREATE TABLE sale_promotions (
      id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales (id), sale_line_id TEXT UNIQUE REFERENCES sale_lines (id),
      promotion_id TEXT NOT NULL REFERENCES promotions (id), name TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), ${stamps})`,
    `CREATE INDEX sale_promotions_sale ON sale_promotions (sale_id)`,
    `CREATE INDEX sale_promotions_promotion ON sale_promotions (promotion_id)`,
    ...["UPDATE", "DELETE"].map((action) => `CREATE TRIGGER sale_promotions_no_${action.toLowerCase()} BEFORE ${action} ON sale_promotions
      BEGIN SELECT RAISE(ABORT, 'A finished sale cannot change'); END`),
  ],
  // 11: variants, combos and the dates things expire.
  [
    `CREATE TABLE product_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, first_name TEXT NOT NULL, second_name TEXT NOT NULL, ${stamps})`,
    // A variant is a product like any other. These only say which group it is in.
    `ALTER TABLE products ADD COLUMN group_id TEXT REFERENCES product_groups (id)`,
    `ALTER TABLE products ADD COLUMN variant_first TEXT`,
    `ALTER TABLE products ADD COLUMN variant_second TEXT`,
    `ALTER TABLE products ADD COLUMN variant_position INTEGER NOT NULL DEFAULT 0`,
    `CREATE INDEX products_group ON products (group_id, variant_position) WHERE group_id IS NOT NULL`,
    `CREATE TABLE combo_items (
      combo_id TEXT NOT NULL REFERENCES products (id), product_id TEXT NOT NULL REFERENCES products (id), position INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0), ${stamps}, PRIMARY KEY (combo_id, product_id), CHECK (combo_id <> product_id))`,
    `CREATE INDEX combo_items_product ON combo_items (product_id)`,
    `CREATE TRIGGER products_combo_without_stock BEFORE UPDATE OF tracked ON products
      WHEN NEW.tracked = 1 AND EXISTS (SELECT 1 FROM combo_items WHERE combo_id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A combo has no stock of its own'); END`,
    `CREATE TRIGGER combo_items_without_stock BEFORE INSERT ON combo_items
      WHEN EXISTS (SELECT 1 FROM products WHERE id = NEW.combo_id AND tracked = 1) BEGIN SELECT RAISE(ABORT, 'A combo has no stock of its own'); END`,
    // What a combo was made of when it was sold, so a return gives back exactly that.
    `CREATE TABLE sale_line_parts (
      id TEXT PRIMARY KEY, sale_line_id TEXT NOT NULL REFERENCES sale_lines (id), product_id TEXT NOT NULL REFERENCES products (id),
      quantity INTEGER NOT NULL CHECK (quantity > 0), ${stamps}, UNIQUE (sale_line_id, product_id))`,
    ...["UPDATE", "DELETE"].map((action) => `CREATE TRIGGER sale_line_parts_no_${action.toLowerCase()} BEFORE ${action} ON sale_line_parts
      BEGIN SELECT RAISE(ABORT, 'A finished sale cannot change'); END`),
    `ALTER TABLE stock_movements ADD COLUMN sale_part_id TEXT REFERENCES sale_line_parts (id)`,
    `CREATE UNIQUE INDEX stock_movements_part ON stock_movements (sale_part_id) WHERE sale_part_id IS NOT NULL`,
    // A combo that comes back moves several products.
    `DROP INDEX stock_movements_refund`,
    `CREATE UNIQUE INDEX stock_movements_refund ON stock_movements (refund_line_id, kind, product_id) WHERE refund_line_id IS NOT NULL`,
    // Notes about what came in, not the stock. "remaining" is what is left with that date.
    `CREATE TABLE expiry_dates (
      id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products (id), day TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0),
      remaining INTEGER NOT NULL CHECK (remaining >= 0), purchase_line_id TEXT REFERENCES purchase_lines (id), ${stamps})`,
    `CREATE INDEX expiry_dates_product ON expiry_dates (product_id, day) WHERE remaining > 0`,
    `CREATE INDEX expiry_dates_day ON expiry_dates (day) WHERE remaining > 0`,
    // Whatever goes out, for any reason, is taken from the first to expire.
    `CREATE TRIGGER expiry_dates_out AFTER INSERT ON stock_movements WHEN NEW.quantity < 0
      BEGIN ${settleExpirySql("NEW.product_id")}; END`,
  ],
  // 12: quotes, orders and layaways, and the points of the customers.
  [
    // A sale kept for later with its prices. When it is delivered, the sale has its same id.
    `CREATE TABLE orders (
      id TEXT PRIMARY KEY, number INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('quote', 'order', 'layaway')),
      state TEXT NOT NULL CHECK (state IN ('open', 'done', 'cancelled')), ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
      customer_id TEXT REFERENCES customers (id), day TEXT, place TEXT NOT NULL, note TEXT NOT NULL, closed_at TEXT, close_note TEXT NOT NULL DEFAULT '',
      base_currency TEXT NOT NULL, prices_include_tax INTEGER NOT NULL CHECK (prices_include_tax IN (0, 1)), total INTEGER NOT NULL CHECK (total >= 0), tax INTEGER NOT NULL CHECK (tax >= 0),
      discount INTEGER NOT NULL CHECK (discount >= 0), promoted INTEGER NOT NULL CHECK (promoted >= 0), price_list TEXT, ${stamps},
      UNIQUE (device_id, number), CHECK (kind = 'quote' OR customer_id IS NOT NULL), CHECK ((state = 'open') = (closed_at IS NULL)))`,
    `CREATE INDEX orders_state ON orders (state, kind, day)`,
    `CREATE INDEX orders_customer ON orders (customer_id) WHERE customer_id IS NOT NULL`,
    `CREATE TABLE order_lines (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders (id), position INTEGER NOT NULL, product_id TEXT REFERENCES products (id),
      presentation_id TEXT REFERENCES product_presentations (id), presentation_name TEXT, name TEXT NOT NULL, price INTEGER NOT NULL CHECK (price >= 0), regular_price INTEGER,
      quantity INTEGER NOT NULL CHECK (quantity > 0), units INTEGER NOT NULL CHECK (units > 0), tax_name TEXT, tax_rate INTEGER NOT NULL,
      tax INTEGER NOT NULL CHECK (tax >= 0), total INTEGER NOT NULL CHECK (total >= 0), discount INTEGER NOT NULL CHECK (discount >= 0), ${stamps})`,
    `CREATE INDEX order_lines_order ON order_lines (order_id, position)`,
    `CREATE TABLE order_promotions (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders (id), order_line_id TEXT REFERENCES order_lines (id),
      promotion_id TEXT NOT NULL REFERENCES promotions (id), name TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), ${stamps})`,
    `CREATE INDEX order_promotions_order ON order_promotions (order_id)`,
    // Money received before the sale. Giving it back is a new record with the same amount.
    `CREATE TABLE order_payments (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders (id), shift_id TEXT NOT NULL REFERENCES shifts (id), kind TEXT NOT NULL CHECK (kind IN ('in', 'back')),
      back_of TEXT UNIQUE REFERENCES order_payments (id), method TEXT NOT NULL, currency TEXT NOT NULL, exchange_rate INTEGER NOT NULL CHECK (exchange_rate > 0),
      amount INTEGER NOT NULL CHECK (amount > 0), base_amount INTEGER NOT NULL CHECK (base_amount >= 0), reference TEXT NOT NULL, ${stamps}, CHECK ((kind = 'back') = (back_of IS NOT NULL)))`,
    `CREATE INDEX order_payments_order ON order_payments (order_id)`,
    `CREATE INDEX order_payments_shift ON order_payments (shift_id)`,
    // What is kept aside right now. It is still in the shop, so it is not a movement of the stock.
    `CREATE TABLE reservations (
      order_id TEXT NOT NULL REFERENCES orders (id), product_id TEXT NOT NULL REFERENCES products (id), quantity INTEGER NOT NULL CHECK (quantity > 0), PRIMARY KEY (order_id, product_id))`,
    `CREATE INDEX reservations_product ON reservations (product_id, quantity)`,
    `CREATE TRIGGER order_payments_open BEFORE INSERT ON order_payments
      WHEN EXISTS (SELECT 1 FROM shift_closings WHERE shift_id = NEW.shift_id) OR (SELECT state FROM orders WHERE id = NEW.order_id) <> 'open'
      BEGIN SELECT RAISE(ABORT, 'It is not open'); END`,
    `CREATE TRIGGER order_payments_not_more BEFORE INSERT ON order_payments
      WHEN NEW.kind = 'in' AND (SELECT COALESCE(SUM(CASE kind WHEN 'in' THEN base_amount ELSE -base_amount END), 0) FROM order_payments WHERE order_id = NEW.order_id)
        >= (SELECT total FROM orders WHERE id = NEW.order_id)
      BEGIN SELECT RAISE(ABORT, 'It is already paid'); END`,
    `CREATE TRIGGER order_payments_same_back BEFORE INSERT ON order_payments
      WHEN NEW.kind = 'back' AND NOT EXISTS (SELECT 1 FROM order_payments p WHERE p.id = NEW.back_of AND p.kind = 'in' AND p.order_id = NEW.order_id
        AND p.method = NEW.method AND p.currency = NEW.currency AND p.amount = NEW.amount AND p.base_amount = NEW.base_amount)
      BEGIN SELECT RAISE(ABORT, 'It gives back something else'); END`,
    `CREATE TRIGGER orders_closed BEFORE UPDATE ON orders WHEN OLD.state <> 'open' OR NEW.id <> OLD.id OR NEW.total <> OLD.total OR NEW.tax <> OLD.tax OR NEW.number <> OLD.number
      BEGIN SELECT RAISE(ABORT, 'This order cannot change'); END`,
    `CREATE TRIGGER orders_done BEFORE UPDATE OF state ON orders WHEN NEW.state = 'done' AND NOT EXISTS (SELECT 1 FROM sales WHERE id = NEW.id)
      BEGIN SELECT RAISE(ABORT, 'It has no sale'); END`,
    // Nobody's money stays in something that does not exist any more.
    `CREATE TRIGGER orders_cancelled BEFORE UPDATE OF state ON orders WHEN NEW.state = 'cancelled'
      AND EXISTS (SELECT 1 FROM order_payments p WHERE p.order_id = NEW.id AND p.kind = 'in' AND NOT EXISTS (SELECT 1 FROM order_payments b WHERE b.back_of = p.id))
      BEGIN SELECT RAISE(ABORT, 'It still has money'); END`,
    `CREATE TRIGGER orders_no_delete BEFORE DELETE ON orders BEGIN SELECT RAISE(ABORT, 'This order cannot change'); END`,
    `CREATE TRIGGER sales_order_open BEFORE INSERT ON sales WHEN EXISTS (SELECT 1 FROM orders WHERE id = NEW.id AND state <> 'open')
      BEGIN SELECT RAISE(ABORT, 'This order is already closed'); END`,
    `CREATE TRIGGER open_sales_not_ordered BEFORE INSERT ON open_sales WHEN EXISTS (SELECT 1 FROM orders WHERE id = NEW.id)
      BEGIN SELECT RAISE(ABORT, 'This sale is already an order'); END`,
    ...["order_lines", "order_promotions", "order_payments"].flatMap((table) => ["UPDATE", "DELETE"].map((action) =>
      `CREATE TRIGGER ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table} BEGIN SELECT RAISE(ABORT, 'This record cannot change'); END`)),
    // Of a delivered order, what had already been received. That money was counted in the shift it came in.
    `ALTER TABLE payments ADD COLUMN order_payment_id TEXT REFERENCES order_payments (id)`,
    `CREATE UNIQUE INDEX payments_order ON payments (order_payment_id) WHERE order_payment_id IS NOT NULL`,
    `DROP VIEW drawer`,
    `CREATE VIEW drawer AS
      SELECT shift_id, kind, currency, CASE kind WHEN 'out' THEN -amount ELSE amount END AS amount FROM cash_movements
      UNION ALL
      SELECT s.shift_id, 'sale', p.currency, CASE p.kind WHEN 'received' THEN p.amount ELSE -p.amount END
        FROM sales s JOIN payments p ON p.sale_id = s.id WHERE p.method = 'cash' AND p.order_payment_id IS NULL AND s.shift_id IS NOT NULL
      UNION ALL
      SELECT shift_id, 'refund', currency, -amount FROM refunds WHERE method = 'cash'
      UNION ALL
      SELECT shift_id, IIF(kind = 'in', 'advance', 'advance_back'), currency, IIF(kind = 'in', amount, -amount) FROM order_payments WHERE method = 'cash'`,
    // Points: always the sum of these rows.
    `ALTER TABLE business ADD COLUMN points_per INTEGER CHECK (points_per > 0)`,
    `ALTER TABLE business ADD COLUMN point_value INTEGER CHECK (point_value > 0)`,
    `ALTER TABLE open_sales ADD COLUMN points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0)`,
    `ALTER TABLE sales ADD COLUMN points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0)`,
    `ALTER TABLE sales ADD COLUMN points_off INTEGER NOT NULL DEFAULT 0 CHECK (points_off >= 0)`,
    `CREATE TABLE point_movements (
      id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers (id), kind TEXT NOT NULL CHECK (kind IN ('earned', 'used', 'lost', 'back', 'adjust')),
      points INTEGER NOT NULL CHECK (points <> 0), sale_id TEXT REFERENCES sales (id), refund_id TEXT REFERENCES refunds (id), note TEXT NOT NULL, ${stamps},
      CHECK ((kind = 'adjust') = (sale_id IS NULL)), CHECK (kind = 'adjust' OR (kind IN ('earned', 'back')) = (points > 0)))`,
    `CREATE INDEX point_movements_customer ON point_movements (customer_id, created_at, points)`,
    `CREATE UNIQUE INDEX point_movements_sale ON point_movements (sale_id, kind) WHERE kind IN ('earned', 'used', 'back')`,
    `CREATE TRIGGER point_movements_not_more BEFORE INSERT ON point_movements
      WHEN NEW.kind = 'used' AND (SELECT COALESCE(SUM(points), 0) FROM point_movements WHERE customer_id = NEW.customer_id) + NEW.points < 0
      BEGIN SELECT RAISE(ABORT, 'There are not enough points'); END`,
    ...["UPDATE", "DELETE"].map((action) => `CREATE TRIGGER point_movements_no_${action.toLowerCase()} BEFORE ${action} ON point_movements
      BEGIN SELECT RAISE(ABORT, 'Points cannot change'); END`),
  ],
];

export class SchemaError extends Error {
  readonly reason: "newer" | "no_backup";
  constructor(reason: "newer" | "no_backup") {
    super(`Cannot open the database: ${reason}`);
    this.reason = reason;
  }
}

async function currentVersion(driver: SqlDriver): Promise<number> {
  const table = await driver.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_info'`);
  if (!table.length) return 0;
  const rows = await driver.all<{ version: number }>(`SELECT version FROM schema_info`);
  return rows[0]?.version ?? 0;
}

/** Upgrades one version at a time; each step is atomic, so a power cut never leaves half a schema. */
export async function migrate(driver: SqlDriver, migrations: typeof MIGRATIONS = MIGRATIONS): Promise<void> {
  let version = await currentVersion(driver);
  if (version > migrations.length) throw new SchemaError("newer");
  if (version > 0 && version < migrations.length) {
    if (!driver.backup) throw new SchemaError("no_backup");
    await driver.backup(`before-v${migrations.length}-from-v${version}`);
  }
  for (; version < migrations.length; version++) {
    const steps: Statement[] = migrations[version]!.map((sql) => ({ sql }));
    if (version === 0) {
      steps.unshift({ sql: `CREATE TABLE schema_info (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL)` });
      steps.push({ sql: `INSERT INTO schema_info (id, version) VALUES (1, 1)` });
    } else {
      steps.push({ sql: `UPDATE schema_info SET version = ? WHERE id = 1`, params: [version + 1] });
    }
    await driver.batch(steps);
  }
}
