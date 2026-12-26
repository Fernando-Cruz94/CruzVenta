import { useCallback, useEffect, useState } from "react";
import type { Supplier } from "@cruzventa/core";
import { PURCHASE_DRAFT, type Bill, type CostChange, type Owed, type Recurring, type Reminder } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Icon, Segments } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { readDay, writeDay } from "../periods.ts";
import { BillDialog, BillList, ExpenseDialog, OwedBox, RaisesDialog, SupplierDialog, SupplierView } from "./BillDialogs.tsx";
import { CostsOnly, HomeTitle, useExpenseNames } from "./BillParts.tsx";
import { PurchaseForm } from "./PurchaseForm.tsx";
import { useMoney } from "./ShiftDialogs.tsx";

const PAGE = 30;
const TABS = ["purchases", "expenses", "owed", "suppliers"] as const;
type Tab = (typeof TABS)[number];
type Dialog = { kind: "expense"; reminder?: Reminder } | { kind: "bill"; id: string } | { kind: "supplier"; supplier: Supplier | null } | { kind: "view"; supplier: Supplier } | { kind: "raises"; changes: CostChange[] };

/** Purchases, expenses, what is owed and to whom. */
export function Bills() {
  const { t, go } = useApp();
  useBack(true, () => go("home"));
  return <CostsOnly title={t("bills")} message={t("bills_owner")}><Content /></CostsOnly>;
}

function Content() {
  const { store, view, go, t, notify, ask } = useApp();
  const names = useExpenseNames();
  const money = useMoney();
  const { day } = useDates();
  const [tab, setTab] = useState<Tab>(TABS.find((one) => one === view) ?? "purchases");
  const [buying, setBuying] = useState(view === "buy");
  const [limit, setLimit] = useState(PAGE);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [data, setData] = useState<{ tab: Tab; bills: Bill[]; owed: Owed; reminders: Reminder[]; recurring: Recurring[]; draft: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const load = useCallback(async () => {
    try {
      const today = writeDay(new Date());
      const [bills, owed, reminders, recurring, draft, people] = await Promise.all([
        tab === "suppliers" ? [] : store.bills.list({ ...(tab === "owed" ? { owed: true } : { kind: tab === "purchases" ? "purchase" as const : "expense" as const }), limit: limit + 1 }),
        store.bills.owed(today), store.bills.reminders(today), store.bills.recurring(), store.getPreference(PURCHASE_DRAFT), store.bills.suppliers(),
      ]);
      setSuppliers(people);
      setData({ tab, bills, owed, reminders, recurring, draft: Boolean(draft && (JSON.parse(draft) as { lines: unknown[] }).lines.length) });
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store, tab, limit]);
  useEffect(() => void load(), [load]);

  const saved = () => { setDialog(null); void load(); };
  const run = (work: Promise<void>) => void work.then(load, (error: unknown) => { console.error(error); notify("error_save", true); });
  async function stop(one: Recurring) {
    if (await ask({ title: t("recurring_stop_title", { name: one.note || names.name(one.category) }), body: t("recurring_stop_body"), yes: t("recurring_stop"), danger: true })) run(store.bills.stopRecurring(one.id));
  }

  if (buying) {
    return <PurchaseForm suppliers={suppliers} onSuppliers={async () => setSuppliers(await store.bills.suppliers())} onClose={() => { setBuying(false); void load(); }}
      onSaved={(changes) => { setBuying(false); setTab("purchases"); void load(); if (changes.length) setDialog({ kind: "raises", changes }); }} />;
  }
  const shown = data?.tab === tab ? data : null;
  return (
    <div className="page">
      <div className="stack narrow">
        <HomeTitle title={t("bills")} onBack={() => go("home")} />
        <Segments label={t("activity_show")} value={tab} onPick={(next) => { setTab(next); setLimit(PAGE); }} options={TABS.map((value) => ({ value, label: t(`bills_${value}`) }))} />
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>}
        {!failed && shown && (
          <>
            {tab === "purchases" && (
              <>
                {shown.draft ? (
                  <div className="notice"><span>{t("purchase_going")}</span><button type="button" className="button primary" onClick={() => setBuying(true)}>{t("purchase_continue")}</button></div>
                ) : <button type="button" className="button primary large" onClick={() => setBuying(true)}><Icon name="plus" />{t("purchase_new")}</button>}
              </>
            )}
            {tab === "expenses" && (
              <>
                <button type="button" className="button primary large" onClick={() => setDialog({ kind: "expense" })}><Icon name="plus" />{t("expense_new")}</button>
                {shown.reminders.map((one) => (
                  <div className="notice" key={one.id + one.month}>
                    <span>{t("reminder", { name: one.note || names.name(one.category), date: day(readDay(one.dueOn)!), amount: money.show(one.amount, one.currency) })}</span>
                    <button type="button" className="button" onClick={() => run(store.bills.skipReminder(one.id, one.month))}>{t("reminder_skip")}</button>
                    <button type="button" className="button primary" onClick={() => setDialog({ kind: "expense", reminder: one })}>{t("reminder_write")}</button>
                  </div>
                ))}
              </>
            )}
            {tab === "owed" && <OwedBox totals={shown.owed.totals} />}
            {tab === "suppliers" && (
              <>
                <button type="button" className="button primary large" onClick={() => setDialog({ kind: "supplier", supplier: null })}><Icon name="plus" />{t("supplier_new")}</button>
                {!suppliers.length && <p className="muted">{t("suppliers_empty")}</p>}
                {suppliers.length > 0 && (
                  <div className="panel flush">
                    {suppliers.map((one) => (
                      <button type="button" key={one.id} className="sale-row" onClick={() => setDialog({ kind: "view", supplier: one })}><span><strong>{one.name}</strong><small>{[one.phone, one.notes].filter(Boolean).join(" · ")}</small></span></button>
                    ))}
                  </div>
                )}
              </>
            )}
            {tab !== "suppliers" && !shown.bills.length && <p className="muted">{t(`bills_${tab}_empty`)}</p>}
            {shown.bills.length > 0 && <BillList bills={shown.bills.slice(0, limit)} name={names.name} onPick={(bill) => setDialog({ kind: "bill", id: bill.id })} />}
            {shown.bills.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
            {tab === "expenses" && shown.recurring.length > 0 && (
              <section className="panel">
                <h2>{t("recurring")}</h2>
                {shown.recurring.map((one) => (
                  <div className="list-row" key={one.id}>
                    <span>{one.note || names.name(one.category)}<br /><small className="muted">{t("recurring_day", { day: one.day, amount: money.show(one.amount, one.currency) })}</small></span>
                    <button type="button" className="button" onClick={() => void stop(one)}>{t("remove")}</button>
                  </div>
                ))}
              </section>
            )}
            {tab === "expenses" && names.added.length > 0 && (
              <section className="panel">
                <h2>{t("expense_categories")}</h2>
                {names.added.map((one) => (
                  <div className="list-row" key={one.id}>
                    <span>{one.name}</span>
                    <button type="button" className="button icon-only" aria-label={`${t("remove")}: ${one.name}`} onClick={() => run(store.bills.removeCategory(one.id).then(names.reload))}><Icon name="close" /></button>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
      {dialog?.kind === "expense" && <ExpenseDialog reminder={dialog.reminder} suppliers={suppliers} onClose={() => { setDialog(null); void names.reload(); }} onSaved={() => { saved(); void names.reload(); }} />}
      {dialog?.kind === "bill" && <BillDialog id={dialog.id} name={names.name} onClose={() => setDialog(null)} onChanged={() => void load()} />}
      {dialog?.kind === "supplier" && <SupplierDialog supplier={dialog.supplier} onClose={() => setDialog(null)} onSaved={saved} onRemoved={saved} />}
      {dialog?.kind === "view" && (
        <SupplierView supplier={dialog.supplier} name={names.name} onClose={() => setDialog(null)} onEdit={() => setDialog({ kind: "supplier", supplier: dialog.supplier })} onBill={(bill) => setDialog({ kind: "bill", id: bill.id })} />
      )}
      {dialog?.kind === "raises" && <RaisesDialog changes={dialog.changes} onClose={() => setDialog(null)} />}
    </div>
  );
}
