import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { checkCustomer, MAX_SALE_NOTE, type Customer, type PriceList } from "@cruzventa/core";
import type { CustomerSummary, OpenSale, Sale, SaleCustomer, SaleDetail } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Icon, Modal, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import { SaleDialog, SaleRows } from "./SaleDialog.tsx";
import { useMoney, useSaveId } from "./ShiftDialogs.tsx";

const PAGE = 20;
const FOUND = 6;

const Foot = ({ saving, onClose }: { saving: boolean; onClose(): void }) => {
  const { t } = useApp();
  return (
    <div className="actions">
      <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
      <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button>
    </div>
  );
};

export function CustomerDialog({ customer, start, onClose, onSaved, onRemoved }: {
  customer: Customer | null;
  /** What was typed while looking for somebody who was not there. */
  start?: string;
  onClose(): void; onSaved(customer: Customer): void; onRemoved?(): void;
}) {
  const { store, t, notify, ask, allow, uses } = useApp();
  const { saving, run } = useSaving();
  const newId = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const isPhone = start !== undefined && /\d/.test(start) && !/\p{L}/u.test(start);
  const [draft, setDraft] = useState({ name: customer?.name ?? (isPhone ? "" : start ?? ""), phone: customer?.phone ?? (isPhone ? start : ""), notes: customer?.notes ?? "", priceListId: customer?.priceListId ?? null });
  const [lists, setLists] = useState<PriceList[]>([]);
  const usesLists = uses("promos");
  useEffect(() => { if (usesLists) store.prices.lists().then(setLists, console.error); }, [store, usesLists]);
  const [checked, setChecked] = useState(false);
  const issues = checked ? checkCustomer(draft) : {};
  function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    setChecked(true);
    if (Object.keys(checkCustomer(draft)).length) return focusFirstError(form.current);
    void run(async () => { const saved = await store.customers.save(draft, customer?.id ?? newId); notify("saved"); onSaved(saved); });
  }
  async function remove() {
    if (!(await allow("customer_remove"))) return;
    if (!(await ask({ title: t("customer_remove_title", { name: customer!.name }), body: t("customer_remove_body"), yes: t("remove"), danger: true }))) return;
    await run(async () => { await store.customers.remove(customer!.id); onRemoved?.(); });
  }
  return (
    <Modal title={t(customer ? "customer_edit" : "customer_new")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <TextField label={t("product_name")} data-start maxLength={80} value={draft.name} onText={(name) => setDraft({ ...draft, name })} error={issues.name && t(issueKey(issues.name))} />
        <TextField label={t("business_phone")} aside={t("optional")} type="tel" maxLength={40} value={draft.phone} onText={(phone) => setDraft({ ...draft, phone })} />
        <TextField label={t("supplier_notes")} aside={t("optional")} maxLength={200} value={draft.notes} onText={(notes) => setDraft({ ...draft, notes })} />
        {lists.length > 0 && <SelectField label={t("list_one")} note={t("customer_list_hint")} value={draft.priceListId ?? ""} onText={(id) => setDraft({ ...draft, priceListId: id || null })}
          options={[{ value: "", label: t("list_usual") }, ...lists.map((one) => ({ value: one.id, label: one.name }))]} />}
        {customer && <button type="button" className="button danger" onClick={() => void remove()}>{t("customer_remove")}</button>}
        <Foot saving={saving} onClose={onClose} />
      </form>
    </Modal>
  );
}

/** Who a customer is and everything that customer bought. */
export function CustomerView({ customer, onClose, onEdit }: { customer: Customer; onClose(): void; onEdit(): void }) {
  const { store, business, t, notify } = useApp();
  const money = useMoney();
  const { dateTime } = useDates();
  const [limit, setLimit] = useState(PAGE);
  const [changes, setChanges] = useState(0);
  const [data, setData] = useState<{ summary: CustomerSummary; sales: Sale[] } | null>(null);
  const [sale, setSale] = useState<SaleDetail | null>(null);
  useEffect(() => {
    Promise.all([store.customers.summary(customer.id), store.sales.list(limit + 1, customer.id)])
      .then(([summary, sales]) => setData({ summary, sales }), (error: unknown) => { console.error(error); notify("error_load", true); });
  }, [store, customer.id, limit, changes, notify]);
  const show = (id: string) => store.sales.get(id).then(setSale, (error: unknown) => { console.error(error); notify("error_load", true); });
  const totals = data?.summary.totals.length ? data.summary.totals : [{ amount: 0, currency: business.baseCurrency }];
  return (
    <Modal wide title={customer.name} onClose={onClose}>
      {(customer.phone || customer.notes) && <p className="muted">{customer.phone && <a href={`tel:${customer.phone.replace(/[^\d+]/g, "")}`}>{customer.phone}</a>}{customer.phone && customer.notes && " · "}{customer.notes}</p>}
      {data && (
        <>
          <div className="amount-box"><span>{t("customer_total")}</span><b>{totals.map(({ amount, currency }) => money.show(amount, currency)).join(" + ")}</b></div>
          <p className="muted">{data.summary.lastAt ? t(data.summary.count === 1 ? "customer_count_one" : "customer_count", { count: data.summary.count, date: dateTime(data.summary.lastAt) }) : t("customer_history_empty")}</p>
          {data.sales.length > 0 && <SaleRows sales={data.sales.slice(0, limit)} onPick={(id) => void show(id)} />}
          {data.sales.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
        </>
      )}
      <div className="actions"><button type="button" className="button" onClick={onEdit}>{t("edit")}</button><button type="button" className="button primary" onClick={onClose}>{t("close")}</button></div>
      {sale && <SaleDialog sale={sale} onSale={setSale} onClose={() => setSale(null)} onChanged={() => setChanges((n) => n + 1)} />}
    </Modal>
  );
}

/** Whose sale it is and what to remember about it. Both can be left empty. */
export function SaleInfoDialog({ sale, onClose, onSave }: { sale: OpenSale; onClose(): void; onSave(customer: SaleCustomer | null, note: string): Promise<void> }) {
  const { store, t, notify } = useApp();
  const { saving, run } = useSaving();
  const [customer, setCustomer] = useState<SaleCustomer | null>(sale.customer);
  const [note, setNote] = useState(sale.note);
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ text: string; items: Customer[] } | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    let current = true;
    store.customers.list({ text, limit: FOUND }).then((items) => { if (current) setFound({ text, items }); }, (error: unknown) => { console.error(error); notify("error_load", true); });
    return () => { current = false; };
  }, [store, text, notify]);
  const pick = (one: SaleCustomer) => { setCustomer({ id: one.id, name: one.name }); setText(""); };
  function onEnter(event: KeyboardEvent) {
    if (event.key !== "Enter" || !text.trim()) return;
    event.preventDefault();
    // Only what is already on screen for what was typed.
    if (found?.text === text && found.items.length === 1) pick(found.items[0]!);
  }
  return (
    <Modal title={t("sale_info")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" noValidate onSubmit={(event) => { event.preventDefault(); void run(() => onSave(customer, note)); }}>
        {customer ? (
          <div className="field">
            <span className="field-label">{t("customer")}</span>
            <div className="list-row"><span><strong>{customer.name}</strong></span>
              <button type="button" className="button icon-only" aria-label={t("customer_take_off", { name: customer.name })} onClick={() => setCustomer(null)}><Icon name="close" /></button></div>
          </div>
        ) : (
          <>
            <TextField label={t("customer")} aside={t("optional")} type="search" placeholder={t("customer_search")} value={text} onText={setText} onKeyDown={onEnter} />
            {found && found.items.length > 0 && (
              <div className="choices">
                {found.items.map((one) => <button type="button" key={one.id} className="button" onClick={() => pick(one)}><span>{one.name}</span><small className="muted">{one.phone}</small></button>)}
              </div>
            )}
            {found && !found.items.length && text.trim() && <p className="muted">{t("customers_not_found")}</p>}
            <button type="button" className="button" onClick={() => setCreating(true)}><Icon name="plus" />{t("customer_new")}</button>
          </>
        )}
        <TextField label={t("sale_note")} aside={t("optional")} maxLength={MAX_SALE_NOTE} value={note} onText={setNote} note={t("sale_note_hint")} />
        <Foot saving={saving} onClose={onClose} />
      </form>
      {creating && <CustomerDialog customer={null} start={text.trim()} onClose={() => setCreating(false)} onSaved={(saved) => { pick(saved); setCreating(false); }} />}
    </Modal>
  );
}
