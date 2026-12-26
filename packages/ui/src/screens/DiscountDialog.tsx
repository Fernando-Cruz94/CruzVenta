import { useRef, useState, type FormEvent } from "react";
import { discountAmount, isDiscountValid, parseScaled, TAX_DECIMALS, type Discount, type DiscountInput } from "@cruzventa/core";
import { Modal, Segments, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, useSaving } from "../form.ts";
import { useMoney } from "./ShiftDialogs.tsx";

const USUAL = [5, 10, 15, 20];

/** Takes something off one sale, before charging it. */
export function DiscountDialog({ gross, onClose, onSave }: { gross: number; onClose(): void; onSave(discount: Discount): Promise<void> }) {
  const { business, t } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const form = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState<DiscountInput["kind"]>("percent");
  const [text, setText] = useState("");
  const [checked, setChecked] = useState(false);
  const base = business.baseCurrency;
  const value = (kind === "percent" ? parseScaled(text, TAX_DECIMALS, business.numberFormat) : money.read(text, base)) ?? 0;
  const discount = { kind, value, gross };
  const valid = isDiscountValid(discount, gross);

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!valid) return focusFirstError(form.current);
    void run(() => onSave(discount));
  }
  return (
    <Modal title={t("discount")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <Segments label={t("discount_kind")} value={kind} onPick={(next) => { setKind(next); setText(""); setChecked(false); }}
          options={[{ value: "percent", label: t("discount_percent") }, { value: "amount", label: t("discount_amount") }]} />
        {kind === "percent" && <div className="bills">{USUAL.map((percent) => <button key={percent} type="button" className="button" onClick={() => setText(String(percent))}>{percent}%</button>)}</div>}
        <TextField label={t(kind === "percent" ? "discount_percent" : "discount_amount")} data-start inputMode="decimal" value={text} onText={setText}
          error={checked && !valid && t(kind === "percent" ? "issue_discount_percent" : "issue_discount_amount", { total: money.show(gross, base) })} />
        <div className="amount-box change-box" aria-live="polite"><span>{t("discount_total")}</span><b>{money.show(gross - discountAmount(discount, gross), base)}</b></div>
        <p className="field-note">{t("discount_hint")}</p>
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t("discount_apply")}</button>
        </div>
      </form>
    </Modal>
  );
}
