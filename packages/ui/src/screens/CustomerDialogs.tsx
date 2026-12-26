import { useEffect, useRef, useState, type FormEvent } from "react";
import { checkCustomer, MAX_SALE_NOTE, type Customer, type PriceList } from "@cruzventa/core";
import { StoreError, type CustomerSummary, type OpenSale, type Order, type Sale, type SaleCustomer, type SaleDetail } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Modal, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import { CustomerPicker } from "./CustomerPicker.tsx";
import { OrderDialog, OrderRows } from "./OrderDialogs.tsx";
import { PointsDialog } from "./PointsDialogs.tsx";
import { SaleDialog, SaleRows } from "./SaleDialog.tsx";
import { useMoney, useSaveId } from "./ShiftDialogs.tsx";

const PAGE = 20;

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
    await run(async () => {
      try {
        await store.customers.remove(customer!.id);
        onRemoved?.();
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "orders_open")) throw error;
        notify("customer_has_orders", true);
      }
    });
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
  const { store, business, uses, t, notify } = useApp();
  const money = useMoney();
  const { dateTime } = useDates();
  const [limit, setLimit] = useState(PAGE);
  const [changes, setChanges] = useState(0);
  const [data, setData] = useState<{ summary: CustomerSummary; sales: Sale[]; orders: Order[]; points: number } | null>(null);
  const [order, setOrder] = useState<string | null>(null);
  const [showPoints, setShowPoints] = useState(false);
  const hasOrders = uses("orders");
  const [sale, setSale] = useState<SaleDetail | null>(null);
  useEffect(() => {
    Promise.all([store.customers.summary(customer.id), store.sales.list(limit + 1, customer.id), hasOrders ? store.orders.list({ customerId: customer.id, limit: 50 }) : [], store.points.balance(customer.id)])
      .then(([summary, sales, orders, points]) => setData({ summary, sales, orders, points }), (error: unknown) => { console.error(error); notify("error_load", true); });
  }, [store, customer.id, limit, changes, hasOrders, notify]);
  const show = (id: string) => store.sales.get(id).then(setSale, (error: unknown) => { console.error(error); notify("error_load", true); });
  const totals = data?.summary.totals.length ? data.summary.totals : [{ amount: 0, currency: business.baseCurrency }];
  return (
    <Modal wide title={customer.name} onClose={onClose}>
      {(customer.phone || customer.notes) && <p className="muted">{customer.phone && <a href={`tel:${customer.phone.replace(/[^\d+]/g, "")}`}>{customer.phone}</a>}{customer.phone && customer.notes && " · "}{customer.notes}</p>}
      {data && (
        <>
          <div className="amount-box"><span>{t("customer_total")}</span><b>{totals.map(({ amount, currency }) => money.show(amount, currency)).join(" + ")}</b></div>
          <p className="muted">{data.summary.lastAt ? t(data.summary.count === 1 ? "customer_count_one" : "customer_count", { count: data.summary.count, date: dateTime(data.summary.lastAt) }) : t("customer_history_empty")}</p>
          {(business.points || data.points !== 0) && (
            <div className="list-row"><span>{t("points")}: <b>{data.points}</b>{business.points && data.points > 0 && <span className="muted"> ({money.show(data.points * business.points.value, business.baseCurrency)})</span>}</span>
              <button type="button" className="button" onClick={() => setShowPoints(true)}>{t("points_see")}</button></div>
          )}
          {data.orders.length > 0 && <div><h3>{t("order_pending")}</h3><OrderRows orders={data.orders} onPick={setOrder} /></div>}
          {data.sales.length > 0 && <SaleRows sales={data.sales.slice(0, limit)} onPick={(id) => void show(id)} />}
          {data.sales.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
        </>
      )}
      <div className="actions"><button type="button" className="button" onClick={onEdit}>{t("edit")}</button><button type="button" className="button primary" onClick={onClose}>{t("close")}</button></div>
      {order && <OrderDialog id={order} onClose={() => setOrder(null)} onChanged={() => setChanges((n) => n + 1)} />}
      {showPoints && <PointsDialog customer={customer} onClose={() => setShowPoints(false)} onChanged={() => setChanges((n) => n + 1)} />}
      {sale && <SaleDialog sale={sale} onSale={setSale} onClose={() => setSale(null)} onChanged={() => setChanges((n) => n + 1)} />}
    </Modal>
  );
}

/** Whose sale it is and what to remember about it. Both can be left empty. */
export function SaleInfoDialog({ sale, onClose, onSave }: { sale: OpenSale; onClose(): void; onSave(customer: SaleCustomer | null, note: string): Promise<void> }) {
  const { t } = useApp();
  const { saving, run } = useSaving();
  const [customer, setCustomer] = useState<SaleCustomer | null>(sale.customer);
  const [note, setNote] = useState(sale.note);
  return (
    <Modal title={t("sale_info")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" noValidate onSubmit={(event) => { event.preventDefault(); void run(() => onSave(customer, note)); }}>
        <CustomerPicker customer={customer} onPick={setCustomer} />
        <TextField label={t("sale_note")} aside={t("optional")} maxLength={MAX_SALE_NOTE} value={note} onText={setNote} note={t("sale_note_hint")} />
        <Foot saving={saving} onClose={onClose} />
      </form>
    </Modal>
  );
}
