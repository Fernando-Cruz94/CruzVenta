import { useCallback, useEffect, useState, type ReactNode } from "react";
import { amountToFinish, EXPENSE_CATEGORIES, isExpenseCategory, payCurrencies, settledBy, type Action, type Source } from "@cruzventa/core";
import type { Bill, Category, PaymentInput } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Segments, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { readDay, writeDay } from "../periods.ts";
import { useMoney } from "./ShiftDialogs.tsx";

/** Costs and debts are for who may see them. An owner can open them for somebody else. */
export const CostsOnly = (props: { title: string; message: string; children: ReactNode }) => <AllowedOnly action="costs" {...props} />;

/** A whole screen that not everybody can open. */
export function AllowedOnly({ action, title, message, children }: { action: Action; title: string; message: string; children: ReactNode }) {
  const { t, can, allow, go } = useApp();
  // An owner's approval ends when the program is locked.
  const [approved, setApproved] = useState(false);
  useEffect(() => () => setApproved(false), []);
  if (can(action) || approved) return children;
  return (
    <div className="page">
      <div className="stack narrow">
        <HomeTitle title={title} onBack={() => go("home")} />
        <section className="panel stack">
          <p>{message}</p>
          <div className="actions start"><button type="button" className="button primary" onClick={() => void allow(action).then(setApproved)}>{t("settings_owner_open")}</button></div>
        </section>
      </div>
    </div>
  );
}

export const HomeTitle = ({ title, onBack }: { title: string; onBack(): void }) => {
  const { t } = useApp();
  return <div className="row title-row"><button type="button" className="button" onClick={onBack}>{t("back")}</button><h1 tabIndex={-1}>{title}</h1></div>;
};

/** The names of the expenses: the usual ones, in the language of the program, and the ones added here. */
export function useExpenseNames() {
  const { store, t } = useApp();
  const [added, setAdded] = useState<{ active: Category[]; all: Map<string, string> }>({ active: [], all: new Map() });
  const reload = useCallback(async () => {
    const [active, all] = await Promise.all([store.bills.categories(), store.bills.categoryNames()]);
    setAdded({ active, all });
  }, [store]);
  useEffect(() => { reload().catch(console.error); }, [reload]);
  const name = useCallback((category: string) => (isExpenseCategory(category) ? t(`expense_${category}`) : added.all.get(category) ?? t("expense_other")), [t, added]);
  const options = [...EXPENSE_CATEGORIES.filter((one) => one !== "other"), ...added.active.map((one) => one.id), "other"].map((value) => ({ value, label: name(value) }));
  return { name, options, added: added.active, reload };
}

/** A day of this device as the moment to save: right now for today, and noon for the others. */
export function dayMoment(text: string): string | null {
  const day = readDay(text);
  const now = new Date();
  if (!day || day > now) return null;
  return writeDay(now) === text ? now.toISOString() : new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12).toISOString();
}

export function useBillText() {
  const { t } = useApp();
  const { day } = useDates();
  const today = writeDay(new Date());
  return {
    /** "Cancelled", "Paid" or until when it can be paid. */
    status: (bill: Bill) => (bill.cancelled ? t("bill_cancelled") : !bill.owed ? t("bill_paid") : !bill.dueDay ? t("bill_unpaid")
      : t(bill.dueDay < today ? "bill_late" : "bill_due", { date: day(readDay(bill.dueDay)!) })),
    isLate: (bill: Bill) => bill.owed > 0 && bill.dueDay !== null && bill.dueDay < today,
  };
}

/** Where the money comes from, in which currency and how much. Untouched, the amount is what finishes the bill. */
export function usePayment(left: number, billCurrency: string, { canWait }: { canWait: boolean }) {
  const { business, shift, t } = useApp();
  const money = useMoney();
  const [source, setSource] = useState<Source | "later">(shift ? "drawer" : "other");
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const currencies = payCurrencies(billCurrency, business);
  const currency = picked && currencies.includes(picked) ? picked : billCurrency;
  const full = amountToFinish(left, billCurrency, currency, business) ?? 0;
  const amount = text === null ? full : money.read(text, currency) ?? -1;
  const payment: PaymentInput | null = source === "later" || left === 0 ? null : { source, currency, amount };
  const settled = payment ? settledBy(left, billCurrency, payment, business) : 0;
  const noShift = payment?.source === "drawer" && !shift;
  return {
    payment, owed: left - (settled ?? 0), isValid: settled !== null && !noShift,
    fields: (checked: boolean) => left > 0 && (
      <>
        <Segments<Source | "later"> label={t("pay_from")} value={source} onPick={setSource}
          options={[{ value: "drawer", label: t("pay_from_drawer") }, { value: "other", label: t("pay_from_other") }, ...(canWait ? [{ value: "later" as const, label: t("pay_later") }] : [])]} />
        {noShift && <p className="field-error" role="alert">{t("pay_no_shift")}</p>}
        {source !== "later" && (
          <>
            {currencies.length > 1 && <Segments label={t("bill_pay_in")} value={currency} onPick={(code) => { setPicked(code); setText(null); }} options={currencies.map((value) => ({ value, label: money.name(value) }))} />}
            <TextField label={t("pay_now")} inputMode="decimal" value={text ?? money.write(full, currency)} onText={setText}
              note={settled !== null && settled < left ? t("pay_rest", { amount: money.show(left - settled, billCurrency) }) : undefined}
              error={checked && settled === null && t("issue_pay_now", { amount: money.show(full, currency) })} />
          </>
        )}
      </>
    ),
  };
}

/** The last day to pay what is left. */
export const DueField = ({ value, onText }: { value: string; onText(text: string): void }) => {
  const { t } = useApp();
  return <TextField label={t("bill_due_day")} aside={t("optional")} type="date" value={value} onText={onText} />;
};
