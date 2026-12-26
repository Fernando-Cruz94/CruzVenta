import { useRef, useState, type FormEvent } from "react";
import {
  cashDue, dueInSecond, formatMoney, formatScaled, getCurrency, leftToPay, MAX_MINOR, MAX_TENDERS, METHODS, parseMoney, RATE_DECIMALS, referenceIssue, settle,
  type Method, type SalePayment, type Tender,
} from "@cruzventa/core";
import { StoreError, type SaleDetail } from "@cruzventa/db";
import { Icon, Modal, Segments, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { issueKey, staleReason, useSaving } from "../form.ts";
import type { MessageKey } from "../i18n/index.ts";
import { TicketDialog } from "./TicketDialog.tsx";

/** Takes the money and finishes a sale, or an order that is delivered. Every sale is paid in full, in one or several ways. */
export function Pay({ total, nextLabel = "sale_next", onCharge, onClose, onNext, onChanged }: {
  total: number; nextLabel?: MessageKey; onClose(): void;
  /** Saves it, with exactly what is on screen. */
  onCharge(payment: SalePayment): Promise<SaleDetail>;
  /** The sale is saved and the person is ready for the next one. */
  onNext(id: string): void;
  /** The prices are not the ones on screen any more. */
  onChanged(): void;
}) {
  const { business, uses, t, notify } = useApp();
  const { saving, run } = useSaving();
  const { baseCurrency, secondCurrency, numberFormat: format } = business;
  /** What was already given, when it is paid in several ways. */
  const [parts, setParts] = useState<Tender[]>([]);
  const [method, setMethod] = useState<Method>("cash");
  const [currency, setCurrency] = useState(baseCurrency);
  const [changeCurrency, setChangeCurrency] = useState(baseCurrency);
  const [text, setText] = useState("");
  const [reference, setReference] = useState("");
  const [checked, setChecked] = useState(false);
  const [done, setDone] = useState<SaleDetail | null>(null);
  const [ticket, setTicket] = useState(false);
  const doneAt = useRef(0);

  const money = (amount: number, code: string) => formatMoney(amount, code, format, code === baseCurrency ? secondCurrency : baseCurrency);
  const { decimals, bills } = getCurrency(currency);
  const isCash = method === "cash";
  const due = isCash && !parts.length ? cashDue(total, business.cashRounding) : total;
  const inSecond = dueInSecond(due, business);
  /** What would finish the sale in the way chosen now. */
  const exact = leftToPay(total, business, parts, method, currency);
  const amount = text.trim() ? parseMoney(text, decimals, format) : 0;
  const current: Tender = { method, currency, amount: amount ?? 0, reference };
  const tenders = amount || !parts.length ? [...parts, current] : parts;
  const isOver = !isCash && amount !== null && exact !== null && amount > exact;
  const issue = isCash ? undefined : referenceIssue(method, reference);
  const paid = amount === null || isOver || issue || (!isCash && !amount) ? null : settle(total, business, { tenders, changeCurrency });
  const missing = amount !== null && exact !== null && !isOver ? (paid?.missing === 0 ? 0 : Math.max(0, exact - amount)) : 0;
  const hasCash = tenders.some((one) => one.method === "cash");

  const write = (value: number) => { setText(value ? formatScaled(value, decimals, format) : ""); setChecked(false); };
  const currencies = [baseCurrency, ...(secondCurrency ? [secondCurrency] : [])].map((value) => ({ value, label: t(`currency_${value}` as "currency_USD") }));
  /** A card is nearly always for all that is left, so it comes already written. */
  function choose(nextMethod: Method, nextCurrency: string, given = parts) {
    const left = nextMethod === "cash" ? 0 : leftToPay(total, business, given, nextMethod, nextCurrency) ?? 0;
    setMethod(nextMethod);
    setCurrency(nextCurrency);
    setText(left ? formatScaled(left, getCurrency(nextCurrency).decimals, format) : "");
    setReference("");
    setChecked(false);
  }
  function addPart() {
    const same = isCash ? parts.find((one) => one.method === "cash" && one.currency === currency) : undefined;
    const next = same ? parts.map((one) => (one === same ? { ...one, amount: one.amount + current.amount } : one)) : [...parts, current];
    setParts(next);
    choose("cash", baseCurrency, next);
  }
  function removePart(part: Tender) {
    const next = parts.filter((one) => one !== part);
    setParts(next);
    choose(method, currency, next);
  }

  function finish(event: FormEvent) {
    event.preventDefault();
    if (!paid || paid.missing > 0) return setChecked(true);
    void run(async () => {
      try {
        const finished = await onCharge({ tenders, changeCurrency });
        doneAt.current = performance.now();
        setDone(finished);
      } catch (error) {
        const stale = staleReason(error);
        if (stale) {
          notify(stale, true);
          return onChanged();
        }
        if (error instanceof StoreError && error.reason === "no_shift") return notify("shift_missing", true);
        console.error(error);
        notify("error_save_sale", true);
      }
    });
  }

  if (done) {
    const change = done.payments.find((payment) => payment.kind === "change");
    const received = done.payments.filter((payment) => payment.kind === "received");
    const paidText = received.map((one) => `${money(one.amount, one.currency)}${one.method === "cash" ? "" : ` (${t(`method_${one.method}`)})`}`).join(" + ");
    // A double tap on "finish" must not hide the change before anyone reads it.
    const next = () => { if (performance.now() - doneAt.current > 700) onNext(done.id); };
    return (
      <Modal key="done" title={t("sale_done")} wide onClose={next}>
        {received.some((one) => one.method === "cash") && (
          <div className="amount-box change-box">
            <span>{t("change")}</span>
            <b>{money(change?.amount ?? 0, change?.currency ?? baseCurrency)}</b>
          </div>
        )}
        <p className="muted">{t("sale_done_detail", { number: done.number, total: money(done.total, done.baseCurrency), paid: paidText })}</p>
        {done.earned > 0 && done.customer && <p className="notice">{t("points_won", { name: done.customer.name, points: done.earned })}</p>}
        <button type="button" className="button" onClick={() => setTicket(true)}>{t("ticket_see")}</button>
        <button type="button" className="button primary large" onClick={next}>{t(nextLabel)}</button>
        {ticket && <TicketDialog sale={done} onClose={() => setTicket(false)} />}
      </Modal>
    );
  }

  const invalid = amount === null || exact === null || (isCash && !paid);
  const example = formatScaled(12.5 * 10 ** decimals, decimals, format);
  const canAdd = missing > 0 && Boolean(amount) && !issue && parts.length < MAX_TENDERS - 1;
  const problem = (invalid && t("issue_received", { example })) || (isOver && t("pay_too_much", { amount: money(exact!, currency) }))
    || (checked && (missing > 0 || !paid) && t(amount ? "pay_short_add" : "pay_short"));
  return (
    <Modal key="pay" title={t("charge")} wide onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={finish} noValidate>
        <div className="pay-total">
          <b>{money(due, baseCurrency)}</b>
          {inSecond !== null && (
            <span className="muted">{t("pay_second", {
              amount: money(inSecond, secondCurrency!), rate: `${getCurrency(baseCurrency).symbol} ${formatScaled(business.exchangeRate!, RATE_DECIMALS, format, { minDecimals: 2 })}`,
            })}</span>
          )}
          {due !== total && <span className="muted">{t("pay_rounded", { total: money(total, baseCurrency) })}</span>}
        </div>
        {parts.length > 0 && (
          <div>
            {parts.map((part, n) => {
              const name = `${t(`method_${part.method}`)} ${money(part.amount, part.currency)}`;
              return (
                <div className="list-row" key={n}>
                  <span>{t(`method_${part.method}`)}{part.reference && <small className="muted"> · {part.reference}</small>}</span>
                  <b>{money(part.amount, part.currency)}</b>
                  <button type="button" className="button icon-only" aria-label={t("pay_remove", { name })} onClick={() => removePart(part)}><Icon name="close" /></button>
                </div>
              );
            })}
            {exact !== null && <p className="pay-left"><b>{t("pay_left", { amount: money(exact, currency) })}</b></p>}
          </div>
        )}
        {total > 0 && uses("cards") && <Segments label={t("pay_with")} value={method} options={METHODS.map((value) => ({ value, label: t(`method_${value}`) }))} onPick={(value) => choose(value, isCash ? currency : baseCurrency)} />}
        {secondCurrency && <Segments label={t("pay_in")} value={currency} options={currencies} onPick={(code) => choose(method, code)} />}
        {isCash && (
          <div className="bills">
            {bills.map((bill) => (
              <button key={bill} type="button" className="button" aria-label={t("bill_add", { amount: money(bill * 10 ** decimals, currency) })}
                onClick={() => write(Math.min(MAX_MINOR, (amount ?? 0) + bill * 10 ** decimals))}>{formatScaled(bill, 0, format)}</button>
            ))}
            {exact !== null && <button type="button" className="button" onClick={() => write(exact)}>{t("pay_exact")}</button>}
          </div>
        )}
        <div className="pay-amounts">
          <TextField label={t(isCash ? "received" : "amount")} aside={getCurrency(currency).code} className="input received" inputMode="decimal" value={text} onText={(value) => { setText(value); setChecked(false); }} error={problem} />
          <button type="button" className="button" onClick={() => write(0)}>{t("pay_clear")}</button>
        </div>
        {!isCash && (
          <>
            <TextField label={t("pay_reference")} aside={t("optional")} maxLength={60} value={reference} onText={setReference} note={t("pay_reference_hint")} error={issue && t(issueKey(issue))} />
            <p className="field-note">{t("pay_other_hint")}</p>
          </>
        )}
        {secondCurrency && hasCash && <Segments label={t("change_in")} value={changeCurrency} options={currencies} onPick={setChangeCurrency} />}
        {(hasCash || missing > 0) && (
          <div className={missing > 0 ? "amount-box" : "amount-box change-box"} aria-live="polite">
            <span>{t(missing > 0 ? "missing" : "change")}</span>
            <b>{invalid || isOver ? "—" : missing > 0 ? money(missing, currency) : money(paid?.change ?? 0, changeCurrency)}</b>
          </div>
        )}
        {canAdd && <button type="button" className="button" onClick={addPart}><Icon name="plus" />{t("pay_add")}</button>}
        <div className="actions pay-actions">
          <button type="button" className="button" onClick={onClose}>{t("back")}</button>
          <button className="button primary large" aria-disabled={saving}>{t(saving ? "saving" : "sale_finish")}</button>
        </div>
      </form>
    </Modal>
  );
}
