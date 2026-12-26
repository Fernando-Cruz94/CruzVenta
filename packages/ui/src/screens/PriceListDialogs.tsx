import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  checkPriceList, isQuantityPriceValid, parseScaled, priceInList, QUANTITY_SCALE, sellsParts, TAX_DECIMALS, formatScaled,
  type Presentation, type PriceList, type Product, type Unit,
} from "@cruzventa/core";
import type { Specials } from "@cruzventa/db";
import { Icon, Modal, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import type { MessageKey } from "../i18n/index.ts";
import { useQuantity } from "../quantity.ts";
import { useMoney, useSaveId } from "./ShiftDialogs.tsx";

/** Reads and writes a percentage. Null when it is not a number. */
export function usePercent() {
  const { business: { numberFormat } } = useApp();
  return {
    read: (text: string) => (text.trim() ? parseScaled(text.replace("%", ""), TAX_DECIMALS, numberFormat) : 0),
    write: (percent: number) => formatScaled(percent, TAX_DECIMALS, numberFormat, { minDecimals: 0 }),
  };
}

/** Which prices this sale uses. */
export function PriceListDialog({ lists, value, onClose, onPick }: { lists: PriceList[]; value: string | null; onClose(): void; onPick(id: string | null): Promise<void> }) {
  const { t } = useApp();
  const { run } = useSaving();
  return (
    <Modal title={t("list_choose")} onClose={onClose}>
      <p className="muted">{t("list_choose_hint")}</p>
      <div className="choices">
        {[{ id: null, name: t("list_usual") }, ...lists].map((one) => (
          <button type="button" key={one.id} className="button" aria-pressed={one.id === value} onClick={() => void run(() => onPick(one.id))}><span>{one.name}</span></button>
        ))}
      </div>
      <div className="actions"><button type="button" className="button" onClick={onClose}>{t("cancel")}</button></div>
    </Modal>
  );
}

export function ListDialog({ list, onClose, onSaved }: { list: PriceList | null; onClose(): void; onSaved(): void }) {
  const { store, t, notify, ask } = useApp();
  const { saving, run } = useSaving();
  const percent = usePercent();
  const newId = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState({ name: list?.name ?? "", percent: list?.percent ? percent.write(list.percent) : "" });
  const [checked, setChecked] = useState(false);
  const input = { name: draft.name, percent: percent.read(draft.percent) ?? -1 };
  const issues = checkPriceList(input);
  const problem = (key: keyof typeof issues) => checked && issues[key] && t(issueKey(issues[key]));
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(issues).length) return focusFirstError(form.current);
    void run(async () => { await store.prices.saveList(input, list?.id ?? newId); notify("saved"); onSaved(); });
  }
  async function remove() {
    if (!(await ask({ title: t("customer_remove_title", { name: list!.name }), body: t("list_remove_body"), yes: t("remove"), danger: true }))) return;
    await run(async () => { await store.prices.removeList(list!.id); onSaved(); });
  }
  return (
    <Modal title={t(list ? "list_edit" : "list_new")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <TextField label={t("product_name")} data-start maxLength={60} placeholder={t("list_name_example")} value={draft.name} onText={(name) => setDraft({ ...draft, name })} error={problem("name")} />
        <TextField label={t("list_percent")} aside={t("optional")} inputMode="decimal" value={draft.percent} onText={(text) => setDraft({ ...draft, percent: text })} note={t("list_percent_hint")} error={problem("percent")} />
        {list && <button type="button" className="button danger" onClick={() => void remove()}>{t("list_remove")}</button>}
        <div className="actions"><button type="button" className="button" onClick={onClose}>{t("cancel")}</button><button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button></div>
      </form>
    </Modal>
  );
}

interface Row {
  key: string;
  units: string;
  price: string;
}

/** The other prices of a product: by quantity and by list. */
export function SpecialsDialog({ product, onClose }: { product: Product; onClose(): void }) {
  const { store, business, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const quantity = useQuantity();
  const form = useRef<HTMLFormElement>(null);
  const base = business.baseCurrency;
  const parts = sellsParts(product.unit);
  const [data, setData] = useState<{ lists: PriceList[]; presentations: Presentation[] } | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  const key = (listId: string, presentationId: string | null) => `${listId} ${presentationId ?? ""}`;
  useEffect(() => {
    Promise.all([store.prices.specials(product.id), store.prices.lists(), store.presentations(product.id)]).then(([specials, lists, presentations]) => {
      setRows(specials.byQuantity.map((one) => ({ key: crypto.randomUUID(), units: quantity.write(one.minQuantity), price: money.write(one.price, base) })));
      setTexts(Object.fromEntries(specials.inLists.map((one) => [key(one.listId, one.presentationId), money.write(one.price, base)])));
      setData({ lists, presentations });
    }).catch((error: unknown) => { console.error(error); notify("error_load", true); onClose(); });
  }, [store, product.id]);
  if (!data) return null;

  const readUnits = (text: string) => (parts ? quantity.read(text) : (parseScaled(text, 0, business.numberFormat) ?? 0) * QUANTITY_SCALE) ?? 0;
  const readPrice = (text: string) => (text.trim() ? money.read(text, base) : null);
  const filled = rows.filter((row) => row.units.trim() || row.price.trim());
  const isRepeated = (row: Row) => filled.some((one) => one !== row && filled.indexOf(one) < filled.indexOf(row) && readUnits(one.units) === readUnits(row.units));
  const unitsWrong = (row: Row) => filled.includes(row) && (!isQuantityPriceValid({ minQuantity: readUnits(row.units), price: 0 }) || isRepeated(row));
  const priceWrong = (text: string) => !isQuantityPriceValid({ minQuantity: 1, price: readPrice(text) ?? -1 });
  const sold = [{ id: null, name: t(`unit_${product.unit}` as MessageKey), price: product.price }, ...data.presentations];
  const slots = data.lists.flatMap((list) => sold.map((one) => ({ list, one, id: key(list.id, one.id) })));
  const example = money.example(base);

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    const inLists: Specials["inLists"] = slots.flatMap(({ list, one, id }) => (texts[id]?.trim() ? [{ listId: list.id, presentationId: one.id, price: readPrice(texts[id]) ?? -1 }] : []));
    if (filled.some((row) => unitsWrong(row) || priceWrong(row.price)) || inLists.some((one) => one.price < 0)) return focusFirstError(form.current);
    void run(async () => {
      await store.prices.saveSpecials(product.id, { byQuantity: filled.map((row) => ({ minQuantity: readUnits(row.units), price: readPrice(row.price)! })), inLists });
      notify("saved");
      onClose();
    });
  }
  const edit = (row: Row, change: Partial<Row>) => setRows(rows.map((one) => (one === row ? { ...one, ...change } : one)));
  return (
    <Modal wide title={t("specials_title", { name: product.name })} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <p className="muted">{t("specials_usual", { amount: money.show(product.price, base) })}</p>
        <section className="group">
          <h3>{t("quantity_prices")}</h3>
          <p className="field-note">{t("quantity_prices_hint")}</p>
          {rows.map((row) => (
            <div className="code-row" key={row.key}>
              <div className="pair">
                <TextField label={t("quantity_from", { unit: t(`unit_${product.unit as Unit}` as MessageKey) })} inputMode={parts ? "decimal" : "numeric"} value={row.units} onText={(units) => edit(row, { units })}
                  error={checked && unitsWrong(row) && t(isRepeated(row) ? "issue_quantity_repeated" : "issue_quantity")} />
                <TextField label={t("quantity_price")} inputMode="decimal" value={row.price} onText={(price) => edit(row, { price })} error={checked && filled.includes(row) && priceWrong(row.price) && t("issue_price_invalid", { example })} />
              </div>
              <button type="button" className="button icon-only" aria-label={`${t("remove")}: ${row.units}`} onClick={() => setRows(rows.filter((one) => one !== row))}><Icon name="close" /></button>
            </div>
          ))}
          <button type="button" className="button" onClick={() => setRows([...rows, { key: crypto.randomUUID(), units: "", price: "" }])}><Icon name="plus" />{t("quantity_price_new")}</button>
        </section>
        <section className="group">
          <h3>{t("lists")}</h3>
          <p className="field-note">{t(data.lists.length ? "list_prices_hint" : "lists_none_hint")}</p>
          {data.lists.map((list) => (
            <div className="pair" key={list.id}>
              {slots.filter((slot) => slot.list === list).map(({ one, id }) => (
                <TextField key={id} label={sold.length > 1 ? `${list.name} · ${one.name}` : list.name} inputMode="decimal" value={texts[id] ?? ""} onText={(text) => setTexts({ ...texts, [id]: text })}
                  placeholder={money.write(priceInList(list, { productId: product.id, presentationId: one.id }, one.price, { listPrices: new Map() }), base)}
                  error={checked && Boolean(texts[id]?.trim()) && priceWrong(texts[id]!) && t("issue_price_invalid", { example })} />
              ))}
            </div>
          ))}
        </section>
        <div className="actions"><button type="button" className="button" onClick={onClose}>{t("cancel")}</button><button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button></div>
      </form>
    </Modal>
  );
}
