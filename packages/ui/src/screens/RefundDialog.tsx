import { useRef, useState, type FormEvent } from "react";
import { QUANTITY_SCALE, REFUND_REASONS, refundNoteIssue, returnsParts, type RefundReason } from "@cruzventa/core";
import { backOptions, itemsLeft, refundAmounts, StoreError, type SaleDetail, type SaleLine } from "@cruzventa/db";
import { Icon, Modal, Segments, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import { useQuantity } from "../quantity.ts";
import { useMoney, useSaveId } from "./ShiftDialogs.tsx";

export const soldName = (line: Pick<SaleLine, "name" | "presentationName">) => (line.presentationName ? `${line.name} · ${line.presentationName}` : line.name);

/** Gives money back, for some products or for all that is left of the sale. */
export function RefundDialog({ sale, kind, onClose, onSaved, onChanged }: {
  sale: SaleDetail; kind: "cancel" | "return"; onClose(): void; onSaved(sale: SaleDetail): void;
  /** Something else was returned meanwhile. */
  onChanged(): void;
}) {
  const { store, business, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const quantity = useQuantity();
  const id = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [damaged, setDamaged] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState<RefundReason>(kind === "cancel" ? "mistake" : "regret");
  const [note, setNote] = useState("");
  const [currency, setCurrency] = useState(sale.baseCurrency);
  /** By default the money goes back the way it came. */
  const options = backOptions(sale);
  const [by, setBy] = useState(options.length ? 0 : -1);
  const back = options[by] ?? null;
  const [checked, setChecked] = useState(false);

  const left = sale.lines.filter((line) => line.returned < line.quantity);
  const leftOf = (line: SaleLine) => line.quantity - line.returned;
  /** Null when it is not a number, or more than what is left. */
  const amountOf = (line: SaleLine) => {
    const text = texts[line.id]?.trim();
    if (!text) return 0;
    const value = quantity.read(text);
    return value !== null && value <= leftOf(line) && (returnsParts(line) || value % QUANTITY_SCALE === 0) ? value : null;
  };
  const valid = left.every((line) => amountOf(line) !== null);
  const items = kind === "cancel" ? itemsLeft(sale)
    : left.filter((line) => amountOf(line)).map((line) => ({ lineId: line.id, quantity: amountOf(line)!, damaged: damaged[line.id] ?? false }));
  const amounts = valid && items.length ? refundAmounts(sale, items, business, currency, back) : null;
  const noteIssue = refundNoteIssue(reason, note);
  const step = (line: SaleLine, by: number) => {
    const next = Math.max(0, Math.min(leftOf(line), (amountOf(line) ?? 0) + by * QUANTITY_SCALE));
    setTexts({ ...texts, [line.id]: next ? quantity.write(next) : "" });
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!amounts || noteIssue) return focusFirstError(form.current);
    void run(async () => {
      try {
        const saved = await store.refunds.save(id, sale.id, { kind, reason, note, currency, back, items }, amounts.amount, amounts.back?.amount);
        notify(kind === "cancel" ? "sale_cancelled" : "return_done");
        onSaved(saved);
      } catch (error) {
        const why = error instanceof StoreError ? error.reason : null;
        if (why === "no_shift") return notify("shift_missing", true);
        if (why !== "sale_changed" && why !== "already_returned") throw error;
        notify("return_changed", true);
        onChanged();
      }
    });
  }
  return (
    <Modal wide title={t(kind === "cancel" ? "sale_cancel_title" : "return_title", { number: sale.number })} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <p>{t(kind === "cancel" ? "sale_cancel_body" : "return_body")}</p>
        {kind === "return" && (
          <div>
            {left.map((line) => {
              const name = soldName(line);
              const amount = amountOf(line);
              return (
                <div className="return-line" key={line.id}>
                  <span>{name}<br /><small className="muted">{t("return_left", { amount: quantity.write(leftOf(line)) })}</small></span>
                  <span className="quantity">
                    <button type="button" aria-label={t("quantity_less", { name })} onClick={() => step(line, -1)}><Icon name="minus" /></button>
                    <input inputMode={returnsParts(line) ? "decimal" : "numeric"} autoComplete="off" placeholder="0" aria-label={t("return_quantity", { name })} aria-invalid={amount === null} value={texts[line.id] ?? ""}
                      onChange={(event) => setTexts({ ...texts, [line.id]: event.target.value })} onFocus={(event) => event.target.select()} />
                    <button type="button" aria-label={t("quantity_more", { name })} onClick={() => step(line, 1)}><Icon name="plus" /></button>
                  </span>
                  {Boolean(amount) && line.productId && (
                    <label className="check"><input type="checkbox" checked={damaged[line.id] ?? false} onChange={(event) => setDamaged({ ...damaged, [line.id]: event.target.checked })} />
                      <span>{t("return_damaged")}</span></label>
                  )}
                </div>
              );
            })}
            {checked && !amounts && <p className="field-error" role="alert">{t("return_none")}</p>}
          </div>
        )}
        <SelectField label={t("reason")} value={reason} onText={(value) => setReason(value as RefundReason)} options={REFUND_REASONS.map((value) => ({ value, label: t(`refund_${value}`) }))} />
        <TextField label={t("note")} aside={reason === "other" ? undefined : t("optional")} maxLength={200} value={note} onText={setNote} error={checked && noteIssue && t(issueKey(noteIssue))} />
        {options.length > 0 && (
          <Segments label={t("return_by")} value={String(by)} onPick={(value) => setBy(Number(value))} options={[
            ...options.map((one, n) => ({ value: String(n), label: `${t(`method_${one.method}`)}${one.currency === sale.baseCurrency ? "" : ` (${one.currency})`}` })), { value: "-1", label: t("method_cash") }]} />
        )}
        {sale.secondCurrency && (!back || Boolean(amounts?.amount)) && (
          <Segments label={t("return_in")} value={currency} onPick={setCurrency} options={[sale.baseCurrency, sale.secondCurrency].map((value) => ({ value, label: money.name(value) }))} />
        )}
        <div className="stack" aria-live="polite">
          {back && (
            <div className="amount-box change-box"><span>{t(`return_back_${back.method}`)}<br /><small className="muted">{t("return_back_hint")}</small></span>
              <b>{amounts ? money.show(amounts.back?.amount ?? 0, back.currency) : "—"}</b></div>
          )}
          {(!back || Boolean(amounts?.amount)) && <div className="amount-box change-box"><span>{t("return_give")}</span><b>{amounts ? money.show(amounts.amount, currency) : "—"}</b></div>}
        </div>
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("back")}</button>
          <button className={kind === "cancel" ? "button danger" : "button primary"} aria-disabled={saving}>{t(saving ? "saving" : kind === "cancel" ? "sale_cancel" : "return_finish")}</button>
        </div>
      </form>
    </Modal>
  );
}
