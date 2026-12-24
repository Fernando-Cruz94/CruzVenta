import { useRef, useState, type FormEvent } from "react";
import {
  checkFreeItem, checkProduct, formatScaled, getCurrency, MAX_QUANTITY, parseMoney, parseScaled, QUANTITY_SCALE,
  type Product, type Tax,
} from "@cruzventa/core";
import type { OpenLine } from "@cruzventa/db";
import { Modal, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";

function usePrice() {
  const { business } = useApp();
  const { decimals } = getCurrency(business.baseCurrency);
  const [text, setText] = useState("");
  return {
    text, setText, price: parseMoney(text, decimals, business.numberFormat) ?? -1,
    example: formatScaled(12.5 * 10 ** decimals, decimals, business.numberFormat),
  };
}

/** Charges something that is not in the catalog. */
export function FreePriceDialog({ taxes, onClose, onAdd }: {
  taxes: Tax[]; onClose(): void; onAdd(name: string, price: number, tax: Tax | undefined): void;
}) {
  const { t } = useApp();
  const form = useRef<HTMLFormElement>(null);
  const { text, setText, price, example } = usePrice();
  const [name, setName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [checked, setChecked] = useState(false);
  const issues = checked ? checkFreeItem({ name, price }) : {};

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(checkFreeItem({ name, price })).length) return focusFirstError(form.current);
    onAdd(name.trim() || t("free_price"), price, taxes.find((tax) => tax.id === taxId));
  }
  return (
    <Modal title={t("free_price")} onClose={onClose}>
      <form ref={form} className="stack" onSubmit={submit} noValidate>
        <p className="muted">{t("free_price_hint")}</p>
        <TextField label={t("product_price")} inputMode="decimal" value={text} onText={setText} error={issues.price && t(issueKey(issues.price), { example })} />
        <TextField label={t("free_name")} aside={t("optional")} maxLength={80} value={name} onText={setName} error={issues.name && t(issueKey(issues.name))} />
        {taxes.length > 0 && (
          <SelectField label={t("product_tax")} value={taxId} onText={setTaxId}
            options={[{ value: "", label: t("product_tax_none") }, ...taxes.map((tax) => ({ value: tax.id, label: tax.name }))]} />
        )}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary">{t("sale_add")}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Creates a product without leaving the sale. */
export function QuickProductDialog({ name: initial, categoryId, onClose, onSaved }: {
  name: string; categoryId: string | null; onClose(): void; onSaved(product: Product): void;
}) {
  const { store, t } = useApp();
  const { saving, run } = useSaving();
  const form = useRef<HTMLFormElement>(null);
  const { text, setText, price, example } = usePrice();
  const [name, setName] = useState(initial);
  const [checked, setChecked] = useState(false);
  const input = { name, code: null, categoryId, taxId: null, cost: 0, price };
  const issues = checked ? checkProduct(input) : {};

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(checkProduct(input)).length) return focusFirstError(form.current);
    void run(async () => onSaved(await store.saveProduct(input)));
  }
  return (
    <Modal title={t("product_new")} onClose={onClose}>
      <form ref={form} className="stack" onSubmit={submit} noValidate>
        <p className="muted">{t("product_quick_hint")}</p>
        <TextField label={t("product_name")} maxLength={80} value={name} onText={setName} error={issues.name && t(issueKey(issues.name))} />
        <TextField label={t("product_price")} inputMode="decimal" data-start={initial ? "" : undefined} value={text} onText={setText} error={issues.price && t(issueKey(issues.price), { example })} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t("product_save_and_add")}</button>
        </div>
      </form>
    </Modal>
  );
}

export function QuantityDialog({ line, onClose, onSave }: { line: OpenLine; onClose(): void; onSave(quantity: number): void }) {
  const { business, t } = useApp();
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState("");
  const [checked, setChecked] = useState(false);
  const units = parseScaled(text, 0, business.numberFormat) ?? 0;
  const valid = units > 0 && units * QUANTITY_SCALE <= MAX_QUANTITY;

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!valid) return focusFirstError(form.current);
    onSave(units * QUANTITY_SCALE);
  }
  return (
    <Modal title={line.name} onClose={onClose}>
      <form ref={form} className="stack" onSubmit={submit} noValidate>
        <TextField label={t("quantity")} inputMode="numeric" placeholder={String(line.quantity / QUANTITY_SCALE)} value={text} onText={setText}
          error={checked && !valid && t("issue_quantity")} />
        <div className="actions">
          <button type="button" className="button danger" onClick={() => onSave(0)}>{t("remove")}</button>
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary">{t("save")}</button>
        </div>
      </form>
    </Modal>
  );
}
