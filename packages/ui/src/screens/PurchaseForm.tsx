import { useEffect, useRef, useState, type FormEvent } from "react";
import { eachOf, lineStock, lineTotal, MAX_MINOR, QUANTITY_SCALE, sellsParts, unitCost, type Presentation, type Product, type PurchaseLineInput, type Supplier, type Unit } from "@cruzventa/core";
import { PURCHASE_DRAFT, StoreError, type CostChange, type PurchasePrice } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Icon, Modal, Segments, SelectField, TextField } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { focusFirstError, useSaving } from "../form.ts";
import type { MessageKey } from "../i18n/index.ts";
import { readDay, writeDay } from "../periods.ts";
import { useQuantity } from "../quantity.ts";
import { SupplierDialog } from "./BillDialogs.tsx";
import { dayMoment, DueField, usePayment } from "./BillParts.tsx";
import { QuickProductDialog } from "./SellDialogs.tsx";
import { useMoney } from "./ShiftDialogs.tsx";
import { ProductPicker } from "./StockDialogs.tsx";

interface Line extends PurchaseLineInput {
  name: string;
  unit: Unit;
  presentationName: string | null;
  units: number;
}
interface Draft {
  id: string;
  supplierId: string;
  day: string;
  document: string;
  note: string;
  currency: string;
  dueDay: string;
  lines: Line[];
}
type Dialog = { kind: "pick" } | { kind: "create"; code: string } | { kind: "line"; product: Product; isNew: boolean; line: Line | null } | { kind: "supplier" };

/** Every line written so far is kept, so a long invoice survives closing the program. */
export function PurchaseForm({ suppliers, onSuppliers, onClose, onSaved }: {
  suppliers: Supplier[]; onSuppliers(): Promise<void>; onClose(): void; onSaved(changes: CostChange[]): void;
}) {
  const { store, business, notify } = useApp();
  const [start, setStart] = useState<Draft | null>(null);
  useEffect(() => {
    const empty: Draft = { id: crypto.randomUUID(), supplierId: "", day: writeDay(new Date()), document: "", note: "", currency: business.baseCurrency, dueDay: "", lines: [] };
    async function load() {
      const text = await store.getPreference(PURCHASE_DRAFT);
      if (!text) return empty;
      const saved = JSON.parse(text) as Draft;
      const inUse = saved.currency === business.baseCurrency || saved.currency === business.secondCurrency;
      // Something may have been removed since then.
      const products = await Promise.all(saved.lines.map(async (line) => {
        const product = await store.getProduct(line.productId);
        return product && (!line.presentationId || (await store.presentations(product.id)).some((one) => one.id === line.presentationId && one.units === line.units)) ? [line] : [];
      }));
      return { ...saved, currency: inUse ? saved.currency : business.baseCurrency, lines: products.flat() };
    }
    load().then(setStart, (error: unknown) => { console.error(error); notify("draft_failed", true); setStart(empty); });
  }, [store]);
  return start && <Form start={start} suppliers={suppliers} onSuppliers={onSuppliers} onClose={onClose} onSaved={onSaved} />;
}

function Form({ start, suppliers, onSuppliers, onClose, onSaved }: {
  start: Draft; suppliers: Supplier[]; onSuppliers(): Promise<void>; onClose(): void; onSaved(changes: CostChange[]): void;
}) {
  const { store, t, notify, ask, allow, uses } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const quantity = useQuantity();
  const { day } = useDates();
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState(start);
  const [checked, setChecked] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const total = draft.lines.reduce((sum, line) => sum + line.total, 0);
  const payment = usePayment(total, draft.currency, { canWait: true });
  const at = dayMoment(draft.day);
  const supplierId = suppliers.some((one) => one.id === draft.supplierId) ? draft.supplierId : "";
  const needsSupplier = payment.owed > 0 && !supplierId;
  const written = draft.lines.length > 0;
  useBack(true, onClose);

  function change(values: Partial<Draft>) {
    const next = { ...draft, ...values };
    setDraft(next);
    store.setPreference(PURCHASE_DRAFT, JSON.stringify(next)).catch((error: unknown) => { console.error(error); notify("error_save", true); });
  }
  async function discard() {
    if (written && !(await ask({ title: t("purchase_discard_title"), body: t("purchase_discard_body"), yes: t("purchase_discard"), danger: true }))) return;
    await run(async () => { await store.setPreference(PURCHASE_DRAFT, ""); onClose(); });
  }
  async function edit(line: Line) {
    const product = await store.getProduct(line.productId);
    if (product) setDialog({ kind: "line", product, isNew: false, line });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!written) return notify("purchase_empty", true);
    if (total > MAX_MINOR) return notify("purchase_too_big", true);
    if (!at || needsSupplier || !payment.isValid) return focusFirstError(form.current);
    void run(async () => {
      try {
        onSaved(await store.bills.savePurchase(draft.id, {
          supplierId: supplierId || null, note: draft.note, document: draft.document, at, dueDay: readDay(draft.dueDay) && draft.dueDay, currency: draft.currency, payment: payment.payment,
          lines: draft.lines.map(({ id, productId, presentationId, quantity: amount, total: cost, startStock, expires }) => ({ id, productId, presentationId, quantity: amount, total: cost, startStock, expires: uses("expiry") && expires ? expires : null })),
        }));
        notify("saved");
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "no_shift")) throw error;
        notify("shift_missing", true);
      }
    });
  }
  return (
    <div className="page">
      <form className="stack narrow" onSubmit={submit} noValidate ref={form}>
        <div className="row title-row">
          <button type="button" className="button" onClick={onClose}>{t("back")}</button>
          <h1 tabIndex={-1}>{t("purchase_new")}</h1>
        </div>
        <section className="panel stack">
          <div className="code-row">
            <SelectField label={t("supplier")} value={supplierId} onText={(id) => change({ supplierId: id })} error={checked && needsSupplier && t("purchase_supplier_needed")}
              options={[{ value: "", label: t("supplier_none") }, ...suppliers.map((one) => ({ value: one.id, label: one.name }))]} />
            <button type="button" className="button" onClick={() => setDialog({ kind: "supplier" })}><Icon name="plus" />{t("supplier_new_short")}</button>
          </div>
          <div className="pair">
            <TextField label={t("bill_day")} type="date" max={writeDay(new Date())} value={draft.day} onText={(day) => change({ day })} error={checked && !at && t("issue_day")} />
            <TextField label={t("bill_document")} aside={t("optional")} maxLength={60} value={draft.document} onText={(document) => change({ document })} />
          </div>
          {money.currencies.length > 1 && (
            // The amounts already written are in one currency, and changing it would change what they mean.
            written ? <p className="muted">{t("purchase_currency", { currency: money.name(draft.currency) })}</p>
              : <Segments label={t("purchase_in")} value={draft.currency} onPick={(currency) => change({ currency })} options={money.currencies.map((value) => ({ value, label: money.name(value) }))} />
          )}
        </section>
        <section className="panel stack">
          <h2>{t("purchase_products")}</h2>
          {!written && <p className="muted">{t("purchase_products_hint")}</p>}
          {written && (
            <div>
              {draft.lines.map((line) => (
                <div className="list-row" key={line.id}>
                  <span><strong>{line.name}</strong><br /><small className="muted">{line.expires && uses("expiry") ? `${t("expiry_will", { date: day(readDay(line.expires)!) })} · ` : ""}{line.presentationName ? `${quantity.write(line.quantity)} × ${line.presentationName}` : quantity.show(line.quantity, line.unit)} · {line.total ? money.show(line.total, draft.currency) : t("purchase_gift")}</small></span>
                  <button type="button" className="button" aria-label={`${t("edit")}: ${line.name}`} onClick={() => void edit(line)}>{t("edit")}</button>
                  <button type="button" className="button icon-only" aria-label={`${t("remove")}: ${line.name}`} onClick={() => change({ lines: draft.lines.filter((one) => one !== line) })}><Icon name="close" /></button>
                </div>
              ))}
            </div>
          )}
          <button type="button" className="button large" onClick={() => setDialog({ kind: "pick" })}><Icon name="plus" />{t("purchase_add")}</button>
        </section>
        {written && (
          <section className="panel stack">
            <div className="amount-box"><span>{t("total")}</span><b>{money.show(total, draft.currency)}</b></div>
            {payment.fields(checked)}
            {payment.owed > 0 && <DueField value={draft.dueDay} onText={(dueDay) => change({ dueDay })} />}
            <TextField label={t("note")} aside={t("optional")} maxLength={200} value={draft.note} onText={(note) => change({ note })} />
          </section>
        )}
        <button className="button primary large" aria-disabled={saving}>{t(saving ? "saving" : "purchase_save")}</button>
        <button type="button" className="button danger" onClick={() => void discard()}>{t("purchase_discard")}</button>
      </form>
      {dialog?.kind === "pick" && (
        <ProductPicker stocked title={t("purchase_add")} onClose={() => setDialog(null)} onPick={(product) => setDialog({ kind: "line", product, isNew: false, line: null })}
          onUnknown={(code) => void allow("products").then((yes) => { if (yes) setDialog({ kind: "create", code }); })} onCreate={() => void allow("products").then((yes) => { if (yes) setDialog({ kind: "create", code: "" }); })} />
      )}
      {dialog?.kind === "create" && (
        <QuickProductDialog name="" code={dialog.code} categoryId={null} save={t("save")} onClose={() => setDialog({ kind: "pick" })} onSaved={(product) => setDialog({ kind: "line", product, isNew: true, line: null })} />
      )}
      {dialog?.kind === "line" && (
        <LineDialog key={dialog.product.id} product={dialog.product} isNew={dialog.isNew} line={dialog.line} currency={draft.currency} onClose={() => setDialog(dialog.line ? null : { kind: "pick" })}
          onSave={(line) => {
            change({ lines: dialog.line ? draft.lines.map((one) => (one.id === line.id ? line : one)) : [...draft.lines, line] });
            // Back to the list: an invoice usually has several products.
            setDialog(dialog.line ? null : { kind: "pick" });
          }} />
      )}
      {dialog?.kind === "supplier" && <SupplierDialog supplier={null} onClose={() => setDialog(null)} onSaved={(supplier) => { setDialog(null); void onSuppliers().then(() => change({ supplierId: supplier.id })); }} />}
    </div>
  );
}

/** One product of the invoice: how much came and what it cost, each or all together. */
function LineDialog(props: { product: Product; isNew: boolean; line: Line | null; currency: string; onClose(): void; onSave(line: Line): void }) {
  const { store, notify } = useApp();
  const [data, setData] = useState<{ presentations: Presentation[]; last: PurchasePrice | null } | null>(null);
  useEffect(() => {
    Promise.all([store.presentations(props.product.id), store.bills.prices(props.product.id, 1)]).then(
      ([presentations, prices]) => setData({ presentations, last: prices[0] ?? null }), (error: unknown) => { console.error(error); notify("error_load", true); props.onClose(); });
  }, [store, props.product.id]);
  return data && <LineForm {...props} {...data} />;
}

function LineForm({ product, isNew, line, currency, presentations, last, onClose, onSave }: {
  product: Product; isNew: boolean; line: Line | null; currency: string; presentations: Presentation[]; last: PurchasePrice | null; onClose(): void; onSave(line: Line): void;
}) {
  const { business, t, uses } = useApp();
  const money = useMoney();
  const quantity = useQuantity();
  const { day } = useDates();
  const form = useRef<HTMLFormElement>(null);
  const boxes = presentations.filter((one) => one.units > QUANTITY_SCALE);
  const [presentationId, setPresentationId] = useState(line ? line.presentationId ?? "" : boxes[0]?.id ?? "");
  const [amount, setAmount] = useState(line ? quantity.write(line.quantity) : "");
  /** Only one of the two is written; the other follows it. */
  const [cost, setCost] = useState<{ by: "each" | "all"; text: string }>(line ? { by: "all", text: money.write(line.total, currency) } : { by: "each", text: "" });
  const [startStock, setStartStock] = useState(line?.startStock ?? isNew);
  const [expires, setExpires] = useState(line?.expires ?? "");
  const canExpire = uses("expiry") && (product.stock !== null || startStock);
  const [checked, setChecked] = useState(false);

  const presentation = presentations.find((one) => one.id === presentationId) ?? null;
  const units = presentation?.units ?? QUANTITY_SCALE;
  const whole = presentation !== null || !sellsParts(product.unit);
  const count = quantity.read(amount) ?? 0;
  const stock = whole && count % QUANTITY_SCALE !== 0 ? null : lineStock(count, units);
  const typed = cost.text.trim() ? money.read(cost.text, currency) : null;
  const total = stock === null || typed === null ? null : cost.by === "all" ? typed : lineTotal(typed, count);
  const each = typed === null ? null : cost.by === "each" ? typed : stock === null ? null : eachOf(typed, count);
  const real = total === null || stock === null ? null : unitCost(total, stock, currency, business);
  const text = (by: "each" | "all", value: number | null) => (cost.by === by ? cost.text : value === null ? "" : money.write(value, currency));

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (stock === null || total === null || (total > 0 && real === null)) return focusFirstError(form.current);
    onSave({
      id: line?.id ?? crypto.randomUUID(), productId: product.id, name: product.name, unit: product.unit, presentationId: presentation?.id ?? null, presentationName: presentation?.name ?? null,
      units, quantity: count, total, startStock: product.stock === null && startStock, expires: canExpire && expires ? expires : null,
    });
  }
  const unitName = t(`unit_${product.unit}` as MessageKey);
  return (
    <Modal title={product.name} onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        {last && <p className="muted">{t("purchase_last", { amount: money.show(last.cost, business.baseCurrency), supplier: last.supplier ?? t("supplier_none"), date: day(new Date(last.at)) })}</p>}
        {presentations.length > 0 && (
          <Segments label={t("purchase_how")} value={presentationId} onPick={setPresentationId}
            options={[{ value: "", label: unitName }, ...presentations.map((one) => ({ value: one.id, label: t("presentation_holds", { name: one.name, amount: quantity.show(one.units, product.unit) }) }))]} />
        )}
        <TextField label={t("quantity")} aside={presentation?.name ?? unitName} data-start inputMode={whole ? "numeric" : "decimal"} value={amount} onText={setAmount}
          error={checked && stock === null && t("issue_stock_quantity", { example: quantity.write(12_000) })} />
        <div className="pair">
          <TextField label={t("purchase_cost_each")} inputMode="decimal" value={text("each", each)} onText={(value) => setCost({ by: "each", text: value })}
            error={checked && typed === null && t("issue_cost_invalid", { example: money.example(currency) })} />
          <TextField label={t("purchase_cost_all")} inputMode="decimal" value={text("all", total)} onText={(value) => setCost({ by: "all", text: value })} />
        </div>
        {total === 0 && <p className="muted">{t("purchase_gift_hint")}</p>}
        {real !== null && <p className="profit" aria-live="polite">{t("purchase_real", { unit: unitName.toLocaleLowerCase(), amount: money.show(real, business.baseCurrency) })}</p>}
        {product.stock === null && (
          <label className="check">
            <input type="checkbox" checked={startStock} onChange={(event) => setStartStock(event.target.checked)} />
            <span>{t("purchase_start_stock")}<br /><small className="muted">{t("purchase_start_stock_hint")}</small></span>
          </label>
        )}
        {canExpire && <TextField label={t("expiry_day")} aside={t("optional")} type="date" value={expires} onText={setExpires} />}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary">{t(line ? "save" : "add")}</button>
        </div>
      </form>
    </Modal>
  );
}
