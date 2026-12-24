import { useEffect, useState } from "react";
import { countTotal, denominations, formatScaled, getCurrency, MAX_PIECES, type CashCount as Count } from "@cruzventa/core";
import type { Shift, ShiftReport } from "@cruzventa/db";
import { Icon, TextField } from "../components.tsx";
import { useApp, useBack, useDirty } from "../context.tsx";
import { focusFirstError, useSaving } from "../form.ts";
import { useMoney } from "./ShiftDialogs.tsx";

/** Counting the drawer. It never shows what should be there: that only appears when it is finished. */
export function CashCount({ shift, onClose, onDone }: { shift: Shift; onClose(): void; onDone(report: ShiftReport): void }) {
  const { store, business, setShift, backUp, t, notify, ask, confirmLeave } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const [currencies, setCurrencies] = useState<string[] | null>(null);
  const [pieces, setPieces] = useState<Record<string, string>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  useDirty("count", note !== "" || [...Object.values(pieces), ...Object.values(other)].some(Boolean));
  const leave = async () => { if (!saving && (await confirmLeave())) onClose(); };
  useBack(true, () => void leave());

  useEffect(() => {
    store.cash.currenciesToCount(shift.id, money.currencies).then(setCurrencies, (error: unknown) => {
      console.error(error);
      notify("error_load", true);
      onClose();
    });
  // Loaded once: the count must not lose what was written.
  }, []);

  const quantity = (key: string) => (/^\d*$/.test(pieces[key]?.trim() ?? "") ? Number(pieces[key] ?? 0) : Number.NaN);
  const countOf = (currency: string): Count => ({
    currency, pieces: denominations(currency).map((value) => ({ value, quantity: quantity(`${currency} ${value}`) })), other: money.read(other[currency] ?? "", currency) ?? -1,
  });
  const write = (key: string, value: number) => setPieces((now) => ({ ...now, [key]: value > 0 ? String(Math.min(MAX_PIECES, value)) : "" }));

  async function finish() {
    if (!currencies || saving) return;
    const counts = currencies.map(countOf);
    const totals = counts.map(countTotal);
    if (totals.includes(null)) {
      notify("cut_too_big", true);
      return focusFirstError(document.querySelector(".count"));
    }
    const amounts = counts.map(({ currency }, n) => money.show(totals[n]!, currency)).join(" · ");
    if (!(await ask({ title: t("cut_confirm_title"), body: t("cut_confirm_body", { amounts }), yes: t("cut_confirm_yes"), no: t("cut_confirm_no") }))) return;
    await run(async () => {
      const report = await store.cash.close(shift.id, counts, note);
      setShift(null);
      onDone(report);
      void backUp("shift");
    });
  }

  if (!currencies) return <div className="empty muted">{t("loading_short")}</div>;
  return (
    <div className="page count">
      <div className="stack wide-page">
        <div className="row">
          <div><h1 tabIndex={-1}>{t("cut_title")}</h1><p className="muted">{t("cut_body")}</p></div>
          <button type="button" className="button" onClick={() => void leave()}>{t("back")}</button>
        </div>
        <div className="count-currencies">
          {currencies.map((currency) => {
            const total = countTotal(countOf(currency));
            const { decimals } = getCurrency(currency);
            return (
              <section className="panel" key={currency} aria-label={money.name(currency)}>
                <h2>{money.name(currency)}</h2>
                {denominations(currency).map((value) => {
                  const key = `${currency} ${value}`;
                  const amount = quantity(key);
                  const valid = amount <= MAX_PIECES;
                  const label = { value: money.show(value, currency) };
                  return (
                    <div className="count-row" key={key}>
                      <span>{formatScaled(value, decimals, business.numberFormat, { minDecimals: value % 10 ** decimals ? decimals : 0 })}</span>
                      <span className="quantity">
                        <button type="button" aria-label={t("cut_less", label)} onClick={() => write(key, (valid ? amount : 0) - 1)}><Icon name="minus" /></button>
                        <input inputMode="numeric" autoComplete="off" placeholder="0" aria-label={t("cut_pieces", label)} aria-invalid={!valid} value={pieces[key] ?? ""}
                          onChange={(event) => setPieces({ ...pieces, [key]: event.target.value })} onFocus={(event) => event.target.select()} />
                        <button type="button" aria-label={t("cut_more", label)} onClick={() => write(key, (valid ? amount : 0) + 1)}><Icon name="plus" /></button>
                      </span>
                      <span>{valid && amount > 0 ? money.write(value * amount, currency) : ""}</span>
                    </div>
                  );
                })}
                <TextField label={t("cut_other")} note={t("cut_other_hint")} inputMode="decimal" placeholder={money.write(0, currency)} value={other[currency] ?? ""}
                  onText={(text) => setOther({ ...other, [currency]: text })}
                  error={money.read(other[currency] ?? "", currency) === null && t("issue_received", { example: money.example(currency) })} />
                <div className="amount-box" aria-live="polite">
                  <span>{t("cut_counted_in", { currency: money.name(currency) })}</span><b>{total === null ? "—" : money.show(total, currency)}</b>
                </div>
              </section>
            );
          })}
        </div>
        <TextField label={t("note")} aside={t("optional")} note={t("cut_note_hint")} maxLength={200} value={note} onText={setNote} />
        <button type="button" className="button primary large" aria-disabled={saving} onClick={() => void finish()}>{t(saving ? "saving" : "cut_finish")}</button>
      </div>
    </div>
  );
}
