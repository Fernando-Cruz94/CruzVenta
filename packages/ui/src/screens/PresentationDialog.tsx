import { useRef, useState, type FormEvent } from "react";
import { checkPresentation, formatMoney, formatScaled, getCurrency, parseMoney, presentationCost, unitProfit, type Issue, type PresentationInput, type Unit } from "@cruzventa/core";
import { Modal, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey } from "../form.ts";
import type { MessageKey } from "../i18n/index.ts";
import { useQuantity } from "../quantity.ts";
import { ScanButton } from "./Scanner.tsx";

/** A box, a pack, half a pound. It is saved together with its product. */
export function PresentationDialog({ value, unit, cost, taxRate, onClose, onSave }: {
  value: PresentationInput | null; unit: Unit; cost: number; taxRate: number; onClose(): void; onSave(value: PresentationInput): void;
}) {
  const { business, t } = useApp();
  const quantity = useQuantity();
  const form = useRef<HTMLFormElement>(null);
  const { decimals } = getCurrency(business.baseCurrency);
  const format = business.numberFormat;
  const [draft, setDraft] = useState({
    name: value?.name ?? "", units: value ? quantity.write(value.units) : "", price: value ? formatScaled(value.price, decimals, format) : "", code: value?.code ?? "",
  });
  const [checked, setChecked] = useState(false);
  const input: PresentationInput = {
    id: value?.id ?? "", name: draft.name, units: quantity.read(draft.units) ?? 0, price: parseMoney(draft.price, decimals, format) ?? -1, code: draft.code.trim() || null,
  };
  const issues = checkPresentation(input);
  const problem = (issue: Issue | undefined, example = "") => checked && issue && t(issueKey(issue), { example });
  const profit = cost && !issues.units && !issues.price ? unitProfit(input.price, presentationCost(cost, input.units), taxRate, business.pricesIncludeTax).amount : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(issues).length) return focusFirstError(form.current);
    onSave({ ...input, id: value?.id ?? crypto.randomUUID() });
  }
  return (
    <Modal title={t(value ? "presentation_edit" : "presentation_new")} onClose={onClose}>
      <form ref={form} className="stack" onSubmit={submit} noValidate>
        <TextField label={t("product_name")} note={t("presentation_name_hint")} maxLength={40} value={draft.name} onText={(name) => setDraft({ ...draft, name })} error={problem(issues.name)} />
        <TextField label={t("presentation_units", { unit: t(`unit_${unit}` as MessageKey) })} note={t("presentation_units_hint")} inputMode="decimal" value={draft.units}
          onText={(units) => setDraft({ ...draft, units })} error={problem(issues.units, quantity.write(24_000))} />
        <TextField label={t("product_price")} inputMode="decimal" value={draft.price} onText={(price) => setDraft({ ...draft, price })}
          error={problem(issues.price, formatScaled(12.5 * 10 ** decimals, decimals, format))} />
        {profit !== null && <p className={profit < 0 ? "profit loss" : "profit"}>{t(profit < 0 ? "product_loss_short" : "product_profit_short", { amount: formatMoney(Math.abs(profit), business.baseCurrency, format, business.secondCurrency) })}</p>}
        <div className="code-row">
          <TextField label={t("product_code")} aside={t("optional")} maxLength={64} value={draft.code} onText={(code) => setDraft({ ...draft, code })} error={problem(issues.code)}
            onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
          <ScanButton onCode={async (code) => { setDraft((old) => ({ ...old, code })); return null; }} />
        </div>
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary">{t(value ? "save" : "add")}</button>
        </div>
      </form>
    </Modal>
  );
}
