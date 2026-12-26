import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  checkExchange, checkMovement, dueInSecond, formatMoney, formatScaled, getCurrency, MOVEMENT_REASONS, parseMoney, RATE_DECIMALS, secondToBase,
  type Money, type MovementKind, type MovementReason,
} from "@cruzventa/core";
import { StoreError } from "@cruzventa/db";
import { Modal, Segments, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import type { MessageKey } from "../i18n/index.ts";

/** Reads and writes amounts of any currency the way this business does. */
export function useMoney() {
  const { business, t } = useApp();
  const { baseCurrency, secondCurrency, numberFormat: format } = business;
  return useMemo(() => {
    const other = (code: string) => (code === baseCurrency ? secondCurrency : baseCurrency);
    return {
      currencies: [baseCurrency, ...(secondCurrency ? [secondCurrency] : [])],
      name: (code: string) => t(`currency_${code}` as "currency_USD"),
      show: (amount: number, code: string) => formatMoney(amount, code, format, other(code)),
      write: (amount: number, code: string) => formatScaled(amount, getCurrency(code).decimals, format),
      /** Empty is zero; null is not a number. */
      read: (text: string, code: string) => (text.trim() ? parseMoney(text, getCurrency(code).decimals, format) : 0),
      example: (code: string) => formatScaled(12.5 * 10 ** getCurrency(code).decimals, getCurrency(code).decimals, format),
    };
  }, [baseCurrency, secondCurrency, format, t]);
}

/** One id per open dialog: trying again after a failure never saves twice. */
export const useSaveId = () => useRef(crypto.randomUUID()).current;

export function OpenShiftDialog({ intro, onClose, onOpened }: { intro?: string; onClose(): void; onOpened(): void }) {
  const { store, setShift, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const id = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [last, setLast] = useState<Money[]>([]);
  const [checked, setChecked] = useState(false);
  useEffect(() => { store.cash.lastCounted().then(setLast, console.error); }, [store]);
  const usable = last.filter((amount) => money.currencies.includes(amount.currency) && amount.amount > 0);

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    const amounts = money.currencies.map((currency) => ({ currency, amount: money.read(texts[currency] ?? "", currency) }));
    if (amounts.some(({ amount }) => amount === null)) return focusFirstError(form.current);
    void run(async () => {
      try {
        setShift(await store.cash.open(id, amounts as Money[]));
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "shift_open")) throw error;
        setShift(await store.cash.current());
        notify("shift_already_open", true);
        return onClose();
      }
      notify("shift_opened");
      onOpened();
    });
  }
  return (
    <Modal title={t("shift_open")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <p>{intro && <>{intro} </>}{t("shift_open_body")}</p>
        {money.currencies.map((currency) => (
          <TextField key={currency} label={t("opening_in", { currency: money.name(currency) })} inputMode="decimal" placeholder={money.write(0, currency)}
            value={texts[currency] ?? ""} onText={(text) => setTexts({ ...texts, [currency]: text })}
            error={checked && money.read(texts[currency] ?? "", currency) === null && t("issue_received", { example: money.example(currency) })} />
        ))}
        {usable.length > 0 && (
          <button type="button" className="button" onClick={() => setTexts(Object.fromEntries(usable.map(({ currency, amount }) => [currency, money.write(amount, currency)])))}>
            {t("shift_use_last")}: {usable.map(({ currency, amount }) => money.show(amount, currency)).join(" · ")}
          </button>
        )}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "shift_open")}</button>
        </div>
      </form>
    </Modal>
  );
}

export const reasonKey = (kind: MovementKind, reason: MovementReason): MessageKey =>
  reason === "exchange" ? "movement_exchange" : (`reason_${kind}_${reason}` as "reason_in_other");

export function MovementDialog({ kind, onClose, onSaved, onExpense }: { kind: MovementKind; onClose(): void; onSaved(): void; onExpense?: () => void }) {
  const { store, business, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const id = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const [currency, setCurrency] = useState(business.baseCurrency);
  const [text, setText] = useState("");
  const [reason, setReason] = useState<MovementReason>(MOVEMENT_REASONS[kind][0]);
  const [note, setNote] = useState("");
  const [checked, setChecked] = useState(false);
  const input = { kind, reason, currency, amount: money.read(text, currency) ?? -1, note };
  const issues = checked ? checkMovement(input) : {};

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(checkMovement(input)).length) return focusFirstError(form.current);
    void run(async () => { await store.cash.move(id, input); notify("saved"); onSaved(); });
  }
  return (
    <Modal title={t(kind === "in" ? "cash_in_title" : "cash_out_title")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        {money.currencies.length > 1 && (
          <Segments label={t("currency")} value={currency} onPick={setCurrency} options={money.currencies.map((value) => ({ value, label: money.name(value) }))} />
        )}
        <TextField label={t("amount")} data-start inputMode="decimal" value={text} onText={setText}
          error={issues.amount && t(issueKey(issues.amount), { example: money.example(currency) })} />
        <SelectField label={t("reason")} value={reason} onText={(value) => (value === "expense" ? onExpense?.() : setReason(value as MovementReason))} note={reason === "supplier" && onExpense ? t("reason_supplier_hint") : undefined}
          options={[...MOVEMENT_REASONS[kind], ...(kind === "out" && onExpense ? ["expense" as const] : [])].map((value) => ({ value, label: t(reasonKey(kind, value)) }))} />
        <TextField label={t("note")} aside={reason === "other" ? undefined : t("optional")} maxLength={200} value={note} onText={setNote} error={issues.note && t(issueKey(issues.note))} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Takes one currency out of the drawer and puts the other in, in a single step. */
export function ExchangeDialog({ onClose, onSaved }: { onClose(): void; onSaved(): void }) {
  const { store, business, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const id = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const { baseCurrency, exchangeRate } = business;
  const secondCurrency = business.secondCurrency!;
  const [from, setFrom] = useState(secondCurrency);
  const [outText, setOutText] = useState("");
  const [inText, setInText] = useState("");
  const [checked, setChecked] = useState(false);
  const to = from === baseCurrency ? secondCurrency : baseCurrency;
  const out = { currency: from, amount: money.read(outText, from) ?? -1 };
  const into = { currency: to, amount: money.read(inText, to) ?? -1 };
  const issues = checked ? checkExchange(out, into) : {};

  /** What the exchange rate says. It is only a suggestion: people round, or agree on another rate. */
  const usual = (amount: number, code: string): number | null => {
    if (amount <= 0) return null;
    if (code === baseCurrency) return dueInSecond(amount, business);
    try { return secondToBase(amount, exchangeRate!, getCurrency(code).decimals, getCurrency(baseCurrency).decimals); } catch { return null; }
  };
  const suggested = usual(out.amount, from);
  function writeOut(text: string, code = from) {
    setOutText(text);
    const amount = usual(money.read(text, code) ?? -1, code);
    setInText(amount ? money.write(amount, code === baseCurrency ? secondCurrency : baseCurrency) : "");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(checkExchange(out, into)).length) return focusFirstError(form.current);
    void run(async () => { await store.cash.exchange(id, out, into); notify("saved"); onSaved(); });
  }
  return (
    <Modal title={t("cash_exchange_title")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <Segments label={t("exchange_gives")} value={from} onPick={(code) => { setFrom(code); writeOut("", code); }}
          options={money.currencies.map((value) => ({ value, label: money.name(value) }))} />
        <TextField label={t("amount")} data-start inputMode="decimal" value={outText} onText={(text) => writeOut(text)}
          error={issues.out && t(issueKey(issues.out), { example: money.example(from) })} />
        <TextField label={t("exchange_gets", { currency: money.name(to) })} inputMode="decimal" value={inText} onText={setInText}
          note={t("cash_exchange_hint", { amount: money.show(suggested ?? 0, to) })}
          error={issues.into && t(issueKey(issues.into), { example: money.example(to) })} />
        <p className="muted">{t("exchange_rate")}: {getCurrency(baseCurrency).symbol} {formatScaled(exchangeRate!, RATE_DECIMALS, business.numberFormat, { minDecimals: 2 })}</p>
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button>
        </div>
      </form>
    </Modal>
  );
}
