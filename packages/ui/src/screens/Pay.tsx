import { useRef, useState, type FormEvent } from "react";
import {
  cashDue, dueInSecond, formatMoney, formatScaled, getCurrency, MAX_MINOR, parseMoney, RATE_DECIMALS, settleCash,
} from "@cruzventa/core";
import { StoreError, type OpenSale, type SaleDetail } from "@cruzventa/db";
import { Modal, Segments, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { useSaving } from "../form.ts";

/** Takes the cash and finishes the sale. Every sale is paid in full. */
export function Pay({ sale, total, onClose, onNext, onChanged }: {
  sale: OpenSale; total: number; onClose(): void;
  /** The sale is saved and the person is ready for the next one. */
  onNext(id: string): void;
  /** The prices are not the ones on screen any more. */
  onChanged(): void;
}) {
  const { store, business, t, notify } = useApp();
  const { saving, run } = useSaving();
  const { baseCurrency, secondCurrency, numberFormat: format } = business;
  const [currency, setCurrency] = useState(baseCurrency);
  const [changeCurrency, setChangeCurrency] = useState(baseCurrency);
  const [text, setText] = useState("");
  const [short, setShort] = useState(false);
  const [done, setDone] = useState<SaleDetail | null>(null);
  const doneAt = useRef(0);

  const money = (amount: number, code: string) => formatMoney(amount, code, format, code === baseCurrency ? secondCurrency : baseCurrency);
  const name = (code: string) => t(`currency_${code}` as "currency_USD");
  const { decimals, bills } = getCurrency(currency);
  const due = cashDue(total, business.cashRounding);
  const inSecond = dueInSecond(due, business);
  const exact = currency === baseCurrency ? due : inSecond;
  const received = text.trim() ? parseMoney(text, decimals, format) : 0;
  const cash = received === null ? null : settleCash(total, business, { currency, received, changeCurrency });

  const write = (amount: number) => { setText(amount ? formatScaled(amount, decimals, format) : ""); setShort(false); };
  const currencies = [baseCurrency, ...(secondCurrency ? [secondCurrency] : [])].map((value) => ({ value, label: name(value) }));

  function finish(event: FormEvent) {
    event.preventDefault();
    if (!cash || received === null || cash.missing > 0) return setShort(true);
    void run(async () => {
      try {
        // Saved again so that what is charged is exactly what is on screen.
        await store.sales.saveOpen(sale);
        const finished = await store.sales.complete(sale.id, { currency, received, changeCurrency }, total);
        doneAt.current = performance.now();
        setDone(finished);
      } catch (error) {
        if (error instanceof StoreError && error.reason === "sale_changed") {
          notify("sale_changed", true);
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
    const paid = done.payments.find((payment) => payment.kind === "received")!;
    // A double tap on "finish" must not hide the change before anyone reads it.
    const next = () => { if (performance.now() - doneAt.current > 700) onNext(done.id); };
    return (
      <Modal key="done" title={t("sale_done")} wide onClose={next}>
        <div className="amount-box change-box">
          <span>{t("change")}</span>
          <b>{money(change?.amount ?? 0, change?.currency ?? baseCurrency)}</b>
        </div>
        <p className="muted">{t("sale_done_detail", { number: done.number, total: money(done.total, done.baseCurrency), paid: money(paid.amount, paid.currency) })}</p>
        <button type="button" className="button primary large" onClick={next}>{t("sale_next")}</button>
      </Modal>
    );
  }

  const invalid = received === null || !cash;
  const missing = !invalid && cash.missing > 0;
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
        {secondCurrency && <Segments label={t("pay_in")} value={currency} options={currencies} onPick={(code) => { setCurrency(code); setText(""); setShort(false); }} />}
        <div className="bills">
          {bills.map((bill) => (
            <button key={bill} type="button" className="button" aria-label={t("bill_add", { amount: money(bill * 10 ** decimals, currency) })}
              onClick={() => write(Math.min(MAX_MINOR, (received ?? 0) + bill * 10 ** decimals))}>{formatScaled(bill, 0, format)}</button>
          ))}
          {exact !== null && <button type="button" className="button" onClick={() => write(exact)}>{t("pay_exact")}</button>}
        </div>
        <div className="pay-amounts">
          <TextField label={t("received")} aside={getCurrency(currency).code} className="input received" inputMode="decimal" value={text} onText={(value) => { setText(value); setShort(false); }}
            error={(invalid && t("issue_received", { example: formatScaled(12.5 * 10 ** decimals, decimals, format) })) || (short && missing && t("pay_short"))} />
          <button type="button" className="button" onClick={() => write(0)}>{t("pay_clear")}</button>
        </div>
        {secondCurrency && <Segments label={t("change_in")} value={changeCurrency} options={currencies} onPick={setChangeCurrency} />}
        <div className={missing ? "amount-box" : "amount-box change-box"} aria-live="polite">
          <span>{t(missing ? "missing" : "change")}</span>
          <b>{invalid ? "—" : missing ? money(cash.missing, currency) : money(cash.change, changeCurrency)}</b>
        </div>
        <div className="actions pay-actions">
          <button type="button" className="button" onClick={onClose}>{t("back")}</button>
          <button className="button primary large" aria-disabled={saving}>{t(saving ? "saving" : "sale_finish")}</button>
        </div>
      </form>
    </Modal>
  );
}
