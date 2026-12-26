import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Product } from "@cruzventa/core";
import { StoreError, type Expiring } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Icon, Modal, Segments, TextField } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { focusFirstError, useSaving } from "../form.ts";
import { readDay, writeDay } from "../periods.ts";
import { useQuantity } from "../quantity.ts";
import { HomeTitle } from "./BillParts.tsx";
import { ProductPicker, StockMoveDialog } from "./StockDialogs.tsx";

const DAYS = ["7", "15", "30", "90"] as const;
type Days = (typeof DAYS)[number];
export const EXPIRY_DAYS = "expiry_days";
export const readDays = (saved: string | null): Days => DAYS.find((one) => one === saved) ?? "30";
/** The last day that counts as "soon". */
export const soonDay = (now: Date, days: Days): string => writeDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + Number(days)));

/** "Expired on…", "Expires today", "Expires on…". */
function useExpiryText() {
  const { t } = useApp();
  const { day } = useDates();
  const today = writeDay(new Date());
  return (date: string) => (date === today ? t("expiry_today") : t(date < today ? "expiry_was" : "expiry_will", { date: day(readDay(date)!) }));
}

/** What expired and what is about to. */
export function Expiry() {
  const { store, t, go, notify, allow } = useApp();
  useBack(true, () => go("home"));
  const quantity = useQuantity();
  const text = useExpiryText();
  const [days, setDays] = useState<Days | null>(null);
  const [data, setData] = useState<Expiring[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "pick" } | { kind: "start"; product: Product } | { kind: "dates"; product: Product } | null>(null);
  const today = writeDay(new Date());

  const load = useCallback(async () => {
    try {
      const chosen = days ?? readDays(await store.getPreference(EXPIRY_DAYS));
      setData(await store.expiry.until(soonDay(new Date(), chosen)));
      setDays(chosen);
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store, days]);
  useEffect(() => void load(), [load]);
  function choose(next: Days) {
    setDays(next);
    store.setPreference(EXPIRY_DAYS, next).catch(console.error);
  }
  async function open(productId: string) {
    try {
      const product = await store.getProduct(productId);
      if (product) setDialog(product.stock === null ? { kind: "start", product } : { kind: "dates", product });
    } catch (error) {
      console.error(error);
      notify("error_load", true);
    }
  }
  const list = (title: string, rows: Expiring[], empty: string) => (
    <section className="stack">
      <h2>{title}</h2>
      {!rows.length && <p className="muted">{empty}</p>}
      {rows.length > 0 && (
        <div className="panel flush">
          {rows.map((row) => (
            <button type="button" key={`${row.productId} ${row.day}`} className="sale-row" onClick={() => void open(row.productId)}>
              <span><strong>{row.name}</strong><small className={row.day < today ? "loss" : undefined}>{text(row.day)}</small></span><b>{quantity.show(row.quantity, row.unit)}</b>
            </button>
          ))}
        </div>
      )}
    </section>
  );
  return (
    <div className="page">
      <div className="stack narrow">
        <HomeTitle title={t("expiry")} onBack={() => go("home")} />
        <button type="button" className="button primary large" onClick={() => void allow("stock").then((yes) => { if (yes) setDialog({ kind: "pick" }); })}><Icon name="plus" />{t("expiry_write")}</button>
        <p className="muted">{t("expiry_hint")}</p>
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>}
        {data && days && !failed && (
          <>
            {list(t("expiry_expired"), data.filter((row) => row.day < today), t("expiry_expired_none"))}
            <Segments label={t("expiry_soon")} value={days} onPick={choose} options={DAYS.map((value) => ({ value, label: t("expiry_days", { days: value }) }))} />
            {list(t("expiry_soon_title", { days }), data.filter((row) => row.day >= today), t("expiry_soon_none"))}
          </>
        )}
      </div>
      {dialog?.kind === "pick" && <ProductPicker title={t("expiry_write")} stocked onClose={() => setDialog(null)} onPick={(product) => void open(product.id)} onUnknown={() => notify("products_not_found")} />}
      {dialog?.kind === "start" && <StockMoveDialog product={dialog.product} action="set" onClose={() => setDialog(null)} onSaved={() => { void open(dialog.product.id); void load(); }} />}
      {dialog?.kind === "dates" && <ExpiryDialog product={dialog.product} onClose={() => setDialog(null)} onChanged={() => void load()} />}
    </div>
  );
}

/** The dates of one product: how much there is with each one, and what can be done with it. */
export function ExpiryDialog({ product, onClose, onChanged }: { product: Product; onClose(): void; onChanged(): void }) {
  const { store, t, notify, ask, allow } = useApp();
  const { saving, run } = useSaving();
  const quantity = useQuantity();
  const text = useExpiryText();
  const today = writeDay(new Date());
  const [data, setData] = useState<{ dates: Expiring[]; undated: number } | null>(null);
  const [editing, setEditing] = useState<{ date: Expiring | null } | null>(null);
  const load = useCallback(() => Promise.all([store.expiry.of(product.id), store.expiry.undated(product.id)]).then(([dates, undated]) => setData({ dates, undated }),
    (error: unknown) => { console.error(error); notify("error_load", true); }), [store, product.id, notify]);
  useEffect(() => void load(), [load]);
  const saved = () => { setEditing(null); void load(); onChanged(); };
  const amount = (value: number) => quantity.show(value, product.unit);

  async function discard(date: Expiring) {
    const id = crypto.randomUUID();
    if (!(await allow("stock"))) return;
    if (!(await ask({ title: t("expiry_out_title", { amount: amount(date.quantity), name: product.name }), body: t("expiry_out_body"), yes: t("expiry_out"), danger: true }))) return;
    await run(async () => {
      try {
        await store.expiry.discard(id, product.id, date.day, date.quantity);
        notify("saved");
      } catch (error) {
        // Something was sold meanwhile: what is shown now is right.
        if (!(error instanceof StoreError && error.reason === "stock_changed")) throw error;
        notify("expiry_changed", true);
      }
      saved();
    });
  }
  return data && (
    <>
      <Modal wide title={product.name} onClose={onClose}>
        <p className="muted">{t("expiry_first_out")}</p>
        {!data.dates.length && <p>{t("expiry_none")}</p>}
        {data.dates.map((date) => (
          <div className="expiry-row" key={date.day}>
            <span><strong className={date.day < today ? "loss" : undefined}>{text(date.day)}</strong><br />{amount(date.quantity)}</span>
            <button type="button" className="button" aria-label={`${t("edit")}: ${text(date.day)}`} onClick={() => void allow("stock").then((yes) => { if (yes) setEditing({ date }); })}>{t("edit")}</button>
            <button type="button" className={date.day < today ? "button danger" : "button"} aria-disabled={saving} aria-label={`${t("expiry_out")}: ${text(date.day)}`} onClick={() => void discard(date)}>{t("expiry_out")}</button>
          </div>
        ))}
        {data.undated > 0 && (
          <div className="notice"><span>{t("expiry_undated", { amount: amount(data.undated) })}</span>
            <button type="button" className="button" onClick={() => void allow("stock").then((yes) => { if (yes) setEditing({ date: null }); })}>{t("expiry_write")}</button></div>
        )}
        <div className="actions"><button type="button" className="button" onClick={onClose}>{t("close")}</button></div>
      </Modal>
      {editing && <DateDialog product={product} date={editing.date} room={data.undated + (editing.date?.quantity ?? 0)} onClose={() => setEditing(null)} onSaved={saved} />}
    </>
  );
}

function DateDialog({ product, date, room, onClose, onSaved }: { product: Product; date: Expiring | null; room: number; onClose(): void; onSaved(): void }) {
  const { store, t, notify } = useApp();
  const { saving, run } = useSaving();
  const quantity = useQuantity();
  const form = useRef<HTMLFormElement>(null);
  const [day, setDay] = useState(date?.day ?? "");
  const [text, setText] = useState(quantity.write(date?.quantity ?? room));
  const [checked, setChecked] = useState(false);
  const value = quantity.read(text);
  const valid = value !== null && value > 0 && value <= room;
  const save = (next: { day: string; quantity: number } | null) => run(async () => {
    try {
      if (date) await store.expiry.change(product.id, date.day, next);
      else await store.expiry.add(product.id, next!.day, next!.quantity);
      notify("saved");
    } catch (error) {
      if (!(error instanceof StoreError && (error.reason === "too_many" || error.reason === "not_found"))) throw error;
      notify("expiry_changed", true);
    }
    onSaved();
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!readDay(day) || !valid) return focusFirstError(form.current);
    void save({ day, quantity: value });
  }
  return (
    <Modal title={t(date ? "expiry_edit" : "expiry_write")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <p><strong>{product.name}</strong></p>
        <TextField label={t("expiry_day")} type="date" data-start value={day} onText={setDay} error={checked && !readDay(day) && t("issue_date")} />
        <TextField label={t("quantity")} aside={product.unit === "unit" ? undefined : t(`unit_${product.unit}`)} inputMode="decimal" note={t("expiry_room", { amount: quantity.show(room, product.unit) })} value={text} onText={setText}
          error={checked && !valid && t("expiry_room", { amount: quantity.show(room, product.unit) })} />
        {date && <button type="button" className="button" onClick={() => void save(null)}>{t("expiry_forget")}</button>}
        <div className="actions"><button type="button" className="button" onClick={onClose}>{t("cancel")}</button><button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button></div>
      </form>
    </Modal>
  );
}
