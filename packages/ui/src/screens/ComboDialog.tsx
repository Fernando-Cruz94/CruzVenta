import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_COMBO, MAX_STOCK, QUANTITY_SCALE, sellsParts, stockQuantity, type Product } from "@cruzventa/core";
import type { ComboPart } from "@cruzventa/db";
import { Icon, Modal, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, useSaving } from "../form.ts";
import { useQuantity } from "../quantity.ts";
import { useMoney } from "./ShiftDialogs.tsx";
import { ProductPicker } from "./StockDialogs.tsx";

type Row = ComboPart & { text: string };

/** What a combo is made of. Selling it takes all of that out of the stock. */
export function ComboDialog({ product, onClose, onSaved }: { product: Product; onClose(): void; onSaved(): void }) {
  const { store, business, t, notify, can } = useApp();
  const { saving, run } = useSaving();
  const quantity = useQuantity();
  const money = useMoney();
  const form = useRef<HTMLFormElement>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    store.combos.items(product.id).then((items) => { setRows((old) => old ?? items.map((item) => ({ ...item, text: quantity.write(item.quantity) }))); if (!items.length) setPicking(true); },
      (error: unknown) => { console.error(error); notify("error_load", true); onClose(); });
  }, [store, product.id]);
  if (!rows) return null;

  /** Half a soda does not exist. Half a pound does. */
  const read = ({ text, unit }: Row) => {
    const value = quantity.read(text);
    return value !== null && value > 0 && value <= MAX_STOCK && (sellsParts(unit) || value % QUANTITY_SCALE === 0) ? value : null;
  };
  const values = rows.map(read);
  const sum = (key: "price" | "cost") => rows.reduce((all, row, n) => all + (stockQuantity(row[key], values[n] ?? 0) ?? 0), 0);
  const [apart, cost] = [sum("price"), rows.some((row) => !row.cost) ? 0 : sum("cost")];
  const show = (amount: number) => money.show(amount, business.baseCurrency);

  function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    setChecked(true);
    if (values.includes(null)) return focusFirstError(form.current);
    if (!rows!.length && !product.comboCount) return notify("combo_empty", true);
    void run(async () => {
      await store.combos.save(product.id, rows!.map((row, n) => ({ productId: row.productId, quantity: values[n]! })));
      notify("saved");
      onSaved();
    });
  }
  function pick(one: Product) {
    setPicking(false);
    if (one.id === product.id || one.comboCount) return notify("combo_inside", true);
    if (rows!.some((row) => row.productId === one.id)) return;
    setRows([...rows!, { productId: one.id, name: one.name, unit: one.unit, price: one.price, cost: one.cost, stock: one.stock, quantity: QUANTITY_SCALE, text: quantity.write(QUANTITY_SCALE) }]);
  }
  return (
    <>
      <Modal wide title={product.name} onClose={() => { if (!saving) onClose(); }}>
        <form className="stack" onSubmit={submit} noValidate ref={form}>
          <p className="muted">{t("combo_hint")}</p>
          {rows.map((row, n) => (
            <div className="combo-row" key={row.productId}>
              <span><strong>{row.name}</strong><br /><small className="muted">{show(row.price)}</small></span>
              <TextField label={t("quantity")} aside={row.unit === "unit" ? undefined : t(`unit_${row.unit}`)} inputMode={sellsParts(row.unit) ? "decimal" : "numeric"} value={row.text}
                onText={(text) => setRows(rows.map((one) => (one === row ? { ...one, text } : one)))} error={checked && values[n] === null && t(sellsParts(row.unit) ? "issue_quantity_parts" : "issue_quantity", { example: quantity.example })} />
              <button type="button" className="button icon-only" aria-label={`${t("remove")}: ${row.name}`} onClick={() => setRows(rows.filter((one) => one !== row))}><Icon name="close" /></button>
            </div>
          ))}
          {rows.length < MAX_COMBO && <button type="button" className="button" onClick={() => setPicking(true)}><Icon name="plus" />{t("combo_add")}</button>}
          {rows.length > 0 && (
            <p className={product.price > apart ? "profit loss" : "profit"} aria-live="polite">{t("combo_apart", { amount: show(apart) })}<b>{t("combo_price", { amount: show(product.price) })}</b>
              {apart > product.price && t("combo_saves", { amount: show(apart - product.price) })}{product.price > apart && t("combo_dear")}
              {can("costs") && cost > 0 && <><br />{t("combo_cost", { amount: show(cost) })}</>}</p>
          )}
          {!rows.length && product.comboCount > 0 && <p className="notice">{t("combo_undo")}</p>}
          <div className="actions"><button type="button" className="button" onClick={onClose}>{t("cancel")}</button><button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button></div>
        </form>
      </Modal>
      {picking && <ProductPicker title={t("combo_add")} stocked onClose={() => setPicking(false)} onPick={pick} onUnknown={() => notify("products_not_found")} />}
    </>
  );
}
