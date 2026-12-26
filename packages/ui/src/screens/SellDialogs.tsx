import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  checkFreeItem, checkProduct, formatMoney, formatScaled, getCurrency, MAX_QUANTITY, parseMoney, parseScaled, QUANTITY_SCALE, sellsParts,
  type Presentation, type Product, type Tax,
} from "@cruzventa/core";
import { StoreError, type OpenLine } from "@cruzventa/db";
import type { MessageKey } from "../i18n/index.ts";
import { Modal, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { useQuantity } from "../quantity.ts";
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
export function QuickProductDialog({ name: initial, code = null, categoryId, save, onClose, onSaved }: {
  name: string; code?: string | null; save?: string; categoryId: string | null; onClose(): void; onSaved(product: Product): void;
}) {
  const { store, t, notify } = useApp();
  const { saving, run } = useSaving();
  const form = useRef<HTMLFormElement>(null);
  const { text, setText, price, example } = usePrice();
  const [name, setName] = useState(initial);
  const [checked, setChecked] = useState(false);
  const input = { name, code, categoryId, taxId: null, cost: 0, price };
  const issues = checked ? checkProduct(input) : {};

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(checkProduct(input)).length) return focusFirstError(form.current);
    void run(async () => {
      try {
        onSaved(await store.saveProduct(input));
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "code_taken")) throw error;
        notify("issue_code_taken", true);
      }
    });
  }
  return (
    <Modal title={t("product_new")} onClose={onClose}>
      <form ref={form} className="stack" onSubmit={submit} noValidate>
        <p className="muted">{t(code ? "scan_unknown_create" : "product_quick_hint")}</p>
        {code && <p>{t("product_code")}: <strong>{code}</strong></p>}
        <TextField label={t("product_name")} maxLength={80} value={name} onText={setName} error={issues.name && t(issueKey(issues.name))} />
        <TextField label={t("product_price")} inputMode="decimal" data-start={initial ? "" : undefined} value={text} onText={setText} error={issues.price && t(issueKey(issues.price), { example })} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{save ?? t("product_save_and_add")}</button>
        </div>
      </form>
    </Modal>
  );
}

export const lineName = (line: OpenLine) => (line.presentationName ? `${line.name} · ${line.presentationName}` : line.name);

/** A product with presentations asks which one is being sold. */
export function PresentationChoice({ product, priceAt = (one, presentation) => presentation?.price ?? one.price, onClose, onPick }: {
  product: Product; priceAt?(product: Product, presentation: Presentation | null): number; onClose(): void; onPick(presentation: Presentation | null): void;
}) {
  const { store, business, t, notify } = useApp();
  const { show } = useQuantity();
  const [options, setOptions] = useState<Presentation[] | null>(null);
  useEffect(() => {
    store.presentations(product.id).then(setOptions, (error: unknown) => { console.error(error); notify("error_load", true); onClose(); });
  }, [store, product.id]);
  const money = (amount: number) => formatMoney(amount, business.baseCurrency, business.numberFormat, business.secondCurrency);
  return options && (
    <Modal title={product.name} onClose={onClose}>
      <p className="muted">{t("presentation_choose")}</p>
      <div className="choices">
        <button type="button" className="button" onClick={() => onPick(null)}><span>{t(`unit_${product.unit}` as MessageKey)}</span><b>{money(priceAt(product, null))}</b></button>
        {options.map((option) => (
          <button key={option.id} type="button" className="button" onClick={() => onPick(option)}>
            <span>{t("presentation_holds", { name: option.name, amount: show(option.units, product.unit) })}</span><b>{money(priceAt(product, option))}</b>
          </button>
        ))}
      </div>
      <div className="actions"><button type="button" className="button" onClick={onClose}>{t("cancel")}</button></div>
    </Modal>
  );
}

export function QuantityDialog({ line, onClose, onSave }: { line: OpenLine; onClose(): void; onSave(quantity: number): void }) {
  const { business, t } = useApp();
  const { write } = useQuantity();
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState("");
  const [checked, setChecked] = useState(false);
  // Half a pound makes sense; half a box or half a bottle does not.
  const parts = sellsParts(line.unit) && !line.presentationId;
  const quantity = parts ? parseScaled(text, 3, business.numberFormat) ?? 0 : (parseScaled(text, 0, business.numberFormat) ?? 0) * QUANTITY_SCALE;
  const valid = quantity > 0 && quantity <= MAX_QUANTITY;

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!valid) return focusFirstError(form.current);
    onSave(quantity);
  }
  return (
    <Modal title={lineName(line)} onClose={onClose}>
      <form ref={form} className="stack" onSubmit={submit} noValidate>
        <TextField label={t("quantity")} aside={parts ? t(`unit_${line.unit}` as MessageKey) : undefined} inputMode={parts ? "decimal" : "numeric"} placeholder={write(line.quantity)} value={text} onText={setText}
          error={checked && !valid && (parts ? t("issue_quantity_parts", { example: write(1500) }) : t("issue_quantity"))} />
        <div className="actions">
          <button type="button" className="button danger" onClick={() => onSave(0)}>{t("remove")}</button>
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary">{t("save")}</button>
        </div>
      </form>
    </Modal>
  );
}
