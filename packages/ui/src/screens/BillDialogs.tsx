import { useEffect, useRef, useState, type FormEvent } from "react";
import { checkSupplier, MAX_MINOR, presentationCost, priceToKeep, unitProfit, type Money, type Presentation, type Product, type Supplier } from "@cruzventa/core";
import { StoreError, type Bill, type BillDetail, type CostChange, type Owed, type PurchasePrice, type Reminder } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Modal, Segments, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import { readDay, writeDay } from "../periods.ts";
import { useQuantity } from "../quantity.ts";
import { dayMoment, DueField, useBillText, useExpenseNames, usePayment } from "./BillParts.tsx";
import { useMoney, useSaveId } from "./ShiftDialogs.tsx";

const Foot = ({ saving, label, onClose }: { saving: boolean; label?: string; onClose(): void }) => {
  const { t } = useApp();
  return (
    <div className="actions">
      <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
      <button className="button primary" aria-disabled={saving}>{saving ? t("saving") : label ?? t("save")}</button>
    </div>
  );
};

/**
 * Something the shop spent that is not goods to sell. From the drawer screen it is always money that just came out of it,
 * so that is all it asks.
 */
export function ExpenseDialog({ fromDrawer, reminder, suppliers = [], onClose, onSaved, onOtherReason }: {
  fromDrawer?: boolean; reminder?: Reminder; suppliers?: Supplier[]; onClose(): void; onSaved(): void; onOtherReason?(): void;
}) {
  const { store, business, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const names = useExpenseNames();
  const id = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const usable = reminder && money.currencies.includes(reminder.currency) ? reminder : null;
  const [draft, setDraft] = useState({
    category: reminder?.category ?? "power", note: reminder?.note ?? "", currency: usable?.currency ?? business.baseCurrency, amount: usable ? money.write(usable.amount, usable.currency) : "",
    day: writeDay(new Date()), supplierId: reminder?.supplierId ?? "", dueDay: "", repeats: false,
  });
  const [checked, setChecked] = useState(false);
  const [adding, setAdding] = useState(false);
  const change = (values: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...values }));
  const total = money.read(draft.amount, draft.currency) ?? 0;
  const payment = usePayment(total, draft.currency, { canWait: true });
  const at = dayMoment(draft.day);

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!total || !at || (!fromDrawer && !payment.isValid)) return focusFirstError(form.current);
    void run(async () => {
      try {
        await store.bills.saveExpense(id, {
          category: draft.category, note: draft.note, currency: draft.currency, total, at, document: "", supplierId: draft.supplierId || null, dueDay: readDay(draft.dueDay) && draft.dueDay,
          payment: fromDrawer ? { source: "drawer", currency: draft.currency, amount: total } : payment.payment,
          repeat: reminder ? { id: reminder.id, month: reminder.month } : draft.repeats ? { day: readDay(draft.day)!.getDate() } : null,
        });
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "no_shift")) throw error;
        return notify("shift_missing", true);
      }
      notify("saved");
      onSaved();
    });
  }
  return (
    <>
      <Modal title={t("expense_new")} onClose={() => { if (!saving) onClose(); }}>
        <form className="stack" onSubmit={submit} noValidate ref={form}>
          {onOtherReason && <button type="button" className="button" onClick={onOtherReason}>{t("expense_not")}</button>}
          <SelectField label={t("expense_what")} value={draft.category} onText={(category) => change({ category })} options={names.options} />
          {!fromDrawer && <button type="button" className="button" onClick={() => setAdding(true)}>{t("expense_category_new")}</button>}
          <TextField label={t("note")} aside={t("optional")} maxLength={200} value={draft.note} onText={(note) => change({ note })} />
          {money.currencies.length > 1 && <Segments label={t("currency")} value={draft.currency} onPick={(currency) => change({ currency })} options={money.currencies.map((value) => ({ value, label: money.name(value) }))} />}
          <TextField label={t("amount")} data-start inputMode="decimal" value={draft.amount} onText={(amount) => change({ amount })}
            error={checked && !total && t("issue_amount_required", { example: money.example(draft.currency) })} />
          {!fromDrawer && (
            <>
              <TextField label={t("bill_day")} type="date" max={writeDay(new Date())} value={draft.day} onText={(day) => change({ day })} error={checked && !at && t("issue_day")} />
              {suppliers.length > 0 && (
                <SelectField label={t("supplier")} aside={t("optional")} value={draft.supplierId} onText={(supplierId) => change({ supplierId })}
                  options={[{ value: "", label: t("supplier_none") }, ...suppliers.map((one) => ({ value: one.id, label: one.name }))]} />
              )}
              {payment.fields(checked)}
              {total > 0 && payment.owed > 0 && <DueField value={draft.dueDay} onText={(dueDay) => change({ dueDay })} />}
              {!reminder && (
                <label className="check">
                  <input type="checkbox" checked={draft.repeats} onChange={(event) => change({ repeats: event.target.checked })} />
                  <span>{t("expense_repeats")}<br /><small className="muted">{t("expense_repeats_hint")}</small></span>
                </label>
              )}
            </>
          )}
          <Foot saving={saving} onClose={onClose} />
        </form>
      </Modal>
      {adding && <CategoryNameDialog onClose={() => setAdding(false)} onSaved={(category) => { setAdding(false); void names.reload().then(() => change({ category })); }} />}
    </>
  );
}

function CategoryNameDialog({ onClose, onSaved }: { onClose(): void; onSaved(id: string): void }) {
  const { store, t } = useApp();
  const { saving, run } = useSaving();
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState("");
  const [checked, setChecked] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!name.trim()) return focusFirstError(form.current);
    void run(async () => onSaved(await store.bills.saveCategory(name)));
  }
  return (
    <Modal title={t("expense_category_new")} onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <TextField label={t("product_name")} data-start maxLength={40} value={name} onText={setName} error={checked && !name.trim() && t("issue_name_required")} />
        <Foot saving={saving} onClose={onClose} />
      </form>
    </Modal>
  );
}

export function SupplierDialog({ supplier, onClose, onSaved, onRemoved }: { supplier: Supplier | null; onClose(): void; onSaved(supplier: Supplier): void; onRemoved?(): void }) {
  const { store, t, notify, ask } = useApp();
  const { saving, run } = useSaving();
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState({ name: supplier?.name ?? "", phone: supplier?.phone ?? "", notes: supplier?.notes ?? "" });
  const [checked, setChecked] = useState(false);
  const issues = checked ? checkSupplier(draft) : {};
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(checkSupplier(draft)).length) return focusFirstError(form.current);
    void run(async () => { const saved = await store.bills.saveSupplier(draft, supplier?.id); notify("saved"); onSaved(saved); });
  }
  async function remove() {
    if (!(await ask({ title: t("supplier_remove_title", { name: supplier!.name }), body: t("supplier_remove_body"), yes: t("remove"), danger: true }))) return;
    await run(async () => {
      try {
        await store.bills.removeSupplier(supplier!.id);
        onRemoved?.();
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "supplier_owed")) throw error;
        notify("supplier_owed", true);
      }
    });
  }
  return (
    <Modal title={t(supplier ? "supplier_edit" : "supplier_new")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <TextField label={t("product_name")} data-start maxLength={80} value={draft.name} onText={(name) => setDraft({ ...draft, name })} error={issues.name && t(issueKey(issues.name))} />
        <TextField label={t("business_phone")} aside={t("optional")} type="tel" maxLength={40} value={draft.phone} onText={(phone) => setDraft({ ...draft, phone })} />
        <TextField label={t("supplier_notes")} aside={t("optional")} maxLength={200} value={draft.notes} onText={(notes) => setDraft({ ...draft, notes })} />
        {supplier && <button type="button" className="button danger" onClick={() => void remove()}>{t("supplier_remove")}</button>}
        <Foot saving={saving} onClose={onClose} />
      </form>
    </Modal>
  );
}

/** A list of purchases and expenses. */
export function BillList({ bills, name, ofSupplier, onPick }: { bills: Bill[]; name(category: string): string; ofSupplier?: boolean; onPick(bill: Bill): void }) {
  const { t } = useApp();
  const money = useMoney();
  const { day } = useDates();
  const text = useBillText();
  return (
    <div className="panel flush">
      {bills.map((bill) => {
        const title = bill.kind === "expense" ? name(bill.category!) : ofSupplier ? t("purchase") : bill.supplier ?? t("supplier_none");
        return (
          <button type="button" key={bill.id} className="sale-row" onClick={() => onPick(bill)}>
            <span><strong className={bill.cancelled ? "undone" : undefined}>{title}</strong>
              <small>{[day(new Date(bill.at)), bill.kind === "expense" && !ofSupplier && bill.supplier, bill.document, bill.note].filter(Boolean).join(" · ")}</small></span>
            <span className="amounts"><b className={bill.cancelled ? "undone" : undefined}>{money.show(bill.total, bill.currency)}</b>
              <small className={text.isLate(bill) ? "loss" : undefined}>{bill.owed > 0 && bill.owed < bill.total ? `${t("bill_left", { amount: money.show(bill.owed, bill.currency) })} · ` : ""}{text.status(bill)}</small></span>
          </button>
        );
      })}
    </div>
  );
}

const PAGE = 20;

export function SupplierView({ supplier, name, onClose, onEdit, onBill }: { supplier: Supplier; name(category: string): string; onClose(): void; onEdit(): void; onBill(bill: Bill): void }) {
  const { store, t, notify } = useApp();
  const [limit, setLimit] = useState(PAGE);
  const [data, setData] = useState<{ bills: Bill[]; owed: Owed } | null>(null);
  useEffect(() => {
    Promise.all([store.bills.list({ supplierId: supplier.id, limit: limit + 1 }), store.bills.owed(writeDay(new Date()), supplier.id)])
      .then(([bills, owed]) => setData({ bills, owed }), (error: unknown) => { console.error(error); notify("error_load", true); });
  }, [store, supplier.id, limit, notify]);
  return (
    <Modal wide title={supplier.name} onClose={onClose}>
      {(supplier.phone || supplier.notes) && <p className="muted">{supplier.phone && <a href={`tel:${supplier.phone.replace(/[^\d+]/g, "")}`}>{supplier.phone}</a>}{supplier.phone && supplier.notes && " · "}{supplier.notes}</p>}
      {data && (
        <>
          <OwedBox totals={data.owed.totals} />
          <h3>{t("supplier_history")}</h3>
          {data.bills.length ? <BillList bills={data.bills.slice(0, limit)} name={name} ofSupplier onPick={onBill} /> : <p className="muted">{t("supplier_history_empty")}</p>}
          {data.bills.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
        </>
      )}
      <div className="actions"><button type="button" className="button" onClick={onEdit}>{t("edit")}</button><button type="button" className="button primary" onClick={onClose}>{t("close")}</button></div>
    </Modal>
  );
}

export function OwedBox({ totals }: { totals: Money[] }) {
  const { t } = useApp();
  const money = useMoney();
  return (
    <div className="amount-box"><span>{t("owed_total")}</span>
      <b>{totals.length ? totals.map(({ amount, currency }) => money.show(amount, currency)).join(" + ") : t("owed_nothing")}</b></div>
  );
}

function PayDialog({ bill, onClose, onSaved }: { bill: Bill; onClose(): void; onSaved(): void }) {
  const { store, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const id = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const [checked, setChecked] = useState(false);
  const payment = usePayment(bill.owed, bill.currency, { canWait: false });
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!payment.isValid) return focusFirstError(form.current);
    void run(async () => { await store.bills.addPayment(id, bill.id, payment.payment!); notify("saved"); onSaved(); });
  }
  return (
    <Modal title={t("bill_pay")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <div className="amount-box"><span>{t("bill_owed")}</span><b>{money.show(bill.owed, bill.currency)}</b></div>
        {payment.fields(checked)}
        <Foot saving={saving} label={t("bill_pay_save")} onClose={onClose} />
      </form>
    </Modal>
  );
}

/** Undoes a payment, or the whole bill. The money goes back to the drawer only if it is really there. */
function UndoDialog({ bill, paymentId, onClose, onDone }: { bill: BillDetail; paymentId: string | null; onClose(): void; onDone(): void }) {
  const { store, shift, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const drawer = bill.payments.filter((one) => !one.undoneAt && one.source === "drawer" && (!paymentId || one.id === paymentId));
  const [toDrawer, setToDrawer] = useState(shift !== null && drawer.length > 0 && drawer.every((one) => one.isOpenShift));
  const [note, setNote] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      if (paymentId) await store.bills.undoPayment(paymentId, toDrawer);
      else await store.bills.cancel(bill.id, toDrawer, note);
      notify(paymentId ? "payment_undone" : "bill_cancelled");
      onDone();
    });
  }
  return (
    <Modal title={t(paymentId ? "payment_undo_title" : bill.kind === "purchase" ? "purchase_cancel_title" : "expense_cancel_title")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate>
        <p>{t(paymentId ? "payment_undo_body" : bill.kind === "purchase" ? "purchase_cancel_body" : "expense_cancel_body")}</p>
        {drawer.length > 0 && (shift ? (
          <label className="check">
            <input type="checkbox" checked={toDrawer} onChange={(event) => setToDrawer(event.target.checked)} />
            <span>{t("undo_to_drawer", { amount: drawer.map((one) => money.show(one.amount, one.currency)).join(" + ") })}<br /><small className="muted">{t("undo_to_drawer_hint")}</small></span>
          </label>
        ) : <p className="muted">{t("undo_no_shift")}</p>)}
        {!paymentId && <TextField label={t("note")} aside={t("optional")} maxLength={200} value={note} onText={setNote} />}
        <div className="actions">
          <button className="button danger" aria-disabled={saving}>{t(paymentId ? "payment_undo" : bill.kind === "purchase" ? "purchase_cancel" : "expense_cancel")}</button>
          <button type="button" className="button primary" onClick={onClose}>{t("back")}</button>
        </div>
      </form>
    </Modal>
  );
}

export function BillDialog({ id, name, onClose, onChanged }: { id: string; name(category: string): string; onClose(): void; onChanged(): void }) {
  const { store, t, notify, allow } = useApp();
  const money = useMoney();
  const quantity = useQuantity();
  const { dateTime, day } = useDates();
  const text = useBillText();
  const [bill, setBill] = useState<BillDetail | null>(null);
  const [dialog, setDialog] = useState<"pay" | { undo: string | null } | null>(null);
  const load = () => store.bills.get(id).then(setBill, (error: unknown) => { console.error(error); notify("error_load", true); });
  useEffect(() => void load(), [store, id]);
  if (!bill) return null;
  const changed = () => { setDialog(null); void load(); onChanged(); };
  const undo = (paymentId: string | null) => void allow("bill_cancel").then((yes) => { if (yes) setDialog({ undo: paymentId }); });
  const show = (amount: number) => money.show(amount, bill.currency);
  return (
    <>
      <Modal wide title={bill.kind === "expense" ? name(bill.category!) : bill.supplier ?? t("purchase")} onClose={onClose}>
        <p className="muted">{[day(new Date(bill.at)), bill.kind === "expense" && bill.supplier, bill.document && t("bill_document_show", { number: bill.document }), bill.by && t("bill_by", { name: bill.by }), bill.note].filter(Boolean).join(" · ")}</p>
        {bill.cancelled && <div className="notice"><span><strong>{t("bill_cancelled")}</strong> · {dateTime(bill.cancelledAt!)}{bill.cancelNote && ` · ${bill.cancelNote}`}</span></div>}
        <div>
          {bill.lines.map((line) => (
            <div className="detail-row" key={line.id}>
              <span>{line.name}<br /><small className="muted">{line.presentationName ? `${quantity.write(line.quantity)} × ${line.presentationName} = ${quantity.show(line.stockQuantity, line.unit)}` : quantity.show(line.quantity, line.unit)}
                {line.cost !== null && ` · ${t("purchase_each", { amount: money.show(line.cost, bill.baseCurrency) })}`}</small></span>
              <span>{line.total ? show(line.total) : t("purchase_gift")}</span>
            </div>
          ))}
          <div className="detail-row strong"><span>{t("total")}</span><span>{show(bill.total)}</span></div>
          {!bill.cancelled && <div className="detail-row"><span>{t("bill_owed")}</span><span className={text.isLate(bill) ? "loss" : undefined}>{bill.owed ? `${show(bill.owed)} · ${text.status(bill)}` : text.status(bill)}</span></div>}
        </div>
        {bill.payments.length > 0 && (
          <section>
            <h3>{t("bill_payments")}</h3>
            {bill.payments.map((one) => (
              <div className="list-row" key={one.id}>
                <span className={one.undoneAt ? "undone" : undefined}>{money.show(one.amount, one.currency)} · {t(one.source === "drawer" ? "pay_from_drawer" : "pay_from_other")}<br /><small className="muted">{dateTime(one.at)}</small></span>
                {one.undoneAt ? <small className="muted">{t("payment_undone")}</small> : <button type="button" className="button" onClick={() => undo(one.id)}>{t("payment_undo")}</button>}
              </div>
            ))}
          </section>
        )}
        <div className="actions">
          {!bill.cancelled && <button type="button" className="button danger" onClick={() => undo(null)}>{t(bill.kind === "purchase" ? "purchase_cancel" : "expense_cancel")}</button>}
          <button type="button" className={bill.owed ? "button" : "button primary"} onClick={onClose}>{t("close")}</button>
          {bill.owed > 0 && <button type="button" className="button primary" onClick={() => setDialog("pay")}>{t("bill_pay")}</button>}
        </div>
      </Modal>
      {dialog === "pay" && <PayDialog bill={bill} onClose={() => setDialog(null)} onSaved={changed} />}
      {dialog !== null && dialog !== "pay" && <UndoDialog bill={bill} paymentId={dialog.undo} onClose={() => setDialog(null)} onDone={changed} />}
    </>
  );
}

/** Who sold a product, when and for how much. */
export function PricesDialog({ product, onClose }: { product: Product; onClose(): void }) {
  const { store, business, t, notify } = useApp();
  const money = useMoney();
  const quantity = useQuantity();
  const { day } = useDates();
  const [rows, setRows] = useState<PurchasePrice[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => { store.bills.prices(product.id, limit + 1).then(setRows, (error: unknown) => { console.error(error); notify("error_load", true); }); }, [store, product.id, limit, notify]);
  // The last price of each supplier is the one that matters to choose.
  const latest = (rows ?? []).filter((row, n, all) => all.findIndex((one) => one.supplier === row.supplier) === n);
  const best = latest.length > 1 ? Math.min(...latest.map((row) => row.cost)) : null;
  return (
    <Modal wide title={t("prices_title", { name: product.name })} onClose={onClose}>
      {rows && !rows.length && <p className="muted">{t("prices_empty")}</p>}
      {rows?.slice(0, limit).map((row) => (
        <div className="detail-row" key={row.billId}>
          <span>{row.supplier ?? t("supplier_none")}{latest.includes(row) && row.cost === best && <b className="good"> · {t("prices_best")}</b>}<br /><small className="muted">{day(new Date(row.at))} · {quantity.show(row.quantity, product.unit)}</small></span>
          <b>{t("purchase_each", { amount: money.show(row.cost, business.baseCurrency) })}</b>
        </div>
      ))}
      {rows && rows.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
      <div className="actions"><button type="button" className="button primary" onClick={onClose}>{t("close")}</button></div>
    </Modal>
  );
}

interface Raise {
  key: string;
  product: Product;
  presentation: Presentation | null;
  before: number;
  now: number;
  suggested: number | null;
}

/** After a purchase: what costs more now, what it leaves and the price that would keep the profit. Nothing changes by itself. */
export function RaisesDialog({ changes, onClose }: { changes: CostChange[]; onClose(): void }) {
  const { store, business, t, notify, allow } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const base = business.baseCurrency;
  const form = useRef<HTMLFormElement>(null);
  const [rows, setRows] = useState<Raise[] | null>(null);
  const [rates, setRates] = useState(new Map<string, number>());
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    async function load() {
      const taxes = await store.listTaxes();
      const found = await Promise.all(changes.map(async ({ productId, before, now }) => {
        const product = await store.getProduct(productId);
        if (!product) return [];
        return [null, ...(await store.presentations(productId))].map((presentation): Raise => {
          const [was, is] = presentation ? [presentationCost(before, presentation.units), presentationCost(now, presentation.units)] : [before, now];
          const price = presentation?.price ?? product.price;
          return { key: presentation?.id ?? productId, product, presentation, before: was, now: is, suggested: priceToKeep(price, was, is, base, business.cashRounding) };
        });
      }));
      const all = found.flat();
      setRates(new Map(taxes.map((tax) => [tax.id, tax.rate])));
      setTexts(Object.fromEntries(all.map((row) => [row.key, money.write(row.suggested ?? row.presentation?.price ?? row.product.price, base)])));
      setRows(all);
    }
    load().catch((error: unknown) => { console.error(error); notify("error_load", true); onClose(); });
  }, [store, changes]);
  if (!rows) return null;
  const value = (row: Raise) => money.read(texts[row.key] ?? "", base);
  const valid = (row: Raise) => { const price = value(row); return price !== null && price > 0 && price <= MAX_MINOR; };
  const chosen = rows.filter((row) => picked[row.key]);
  const profit = (row: Raise, price: number) => unitProfit(price, row.now, rates.get(row.product.taxId ?? "") ?? 0, business.pricesIncludeTax).amount;

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!chosen.length) return onClose();
    if (!chosen.every(valid)) return focusFirstError(form.current);
    void allow("products").then((yes) => (yes ? run(async () => {
      await store.setPrices(chosen.map((row) => ({ productId: row.product.id, presentationId: row.presentation?.id ?? null, price: value(row)! })));
      notify("saved");
      onClose();
    }) : undefined));
  }
  return (
    <Modal wide title={t("raises_title")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <p className="muted">{t("raises_body")}</p>
        {rows.map((row) => {
          const price = row.presentation?.price ?? row.product.price;
          const left = profit(row, price);
          const name = row.presentation ? `${row.product.name} · ${row.presentation.name}` : row.product.name;
          return (
            <section className="group" key={row.key}>
              <h3>{name}</h3>
              <div className="detail-row"><span>{t("raises_cost")}</span><span>{money.show(row.before, base)} → <b>{money.show(row.now, base)}</b></span></div>
              <div className="detail-row"><span>{t("raises_leaves", { price: money.show(price, base) })}</span><b className={left < 0 ? "loss" : undefined}>{money.show(left, base)}</b></div>
              <label className="check">
                <input type="checkbox" checked={picked[row.key] ?? false} onChange={(event) => setPicked({ ...picked, [row.key]: event.target.checked })} />
                <span>{t("raises_change", { price: money.show((valid(row) ? value(row) : null) ?? price, base) })}</span>
              </label>
              {picked[row.key] && (
                <TextField label={t("raises_new_price", { name })} inputMode="decimal" value={texts[row.key] ?? ""} onText={(text) => setTexts({ ...texts, [row.key]: text })}
                  note={valid(row) ? t("raises_would_leave", { amount: money.show(profit(row, value(row)!), base) }) : undefined}
                  error={checked && !valid(row) && t("issue_price_required", { example: money.example(base) })} />
              )}
            </section>
          );
        })}
        <div className="actions">
          {chosen.length > 0 && <button type="button" className="button" onClick={onClose}>{t("raises_keep")}</button>}
          <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : chosen.length ? "raises_save" : "raises_keep")}</button>
        </div>
      </form>
    </Modal>
  );
}
