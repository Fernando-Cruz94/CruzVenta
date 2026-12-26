import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  checkStockMove, isStockAmount, MAX_STOCK, QUANTITY_SCALE, stockQuantity, WASTE_REASONS,
  type Presentation, type Product, type StockMoveKind, type Unit, type WasteReason,
} from "@cruzventa/core";
import type { StockMovement } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Icon, Modal, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import type { MessageKey } from "../i18n/index.ts";
import { useProductList } from "../productList.ts";
import { useQuantity } from "../quantity.ts";
import { ExpiryDialog } from "./Expiry.tsx";
import { ProductPhoto } from "./ProductPhoto.tsx";
import { ScanButton } from "./Scanner.tsx";
import { useSaveId } from "./ShiftDialogs.tsx";

/** "Set" leaves the stock at the number written. */
export type StockAction = StockMoveKind | "set";

/** "12 lb", or "Sold out" when there is nothing. */
export function useStockText() {
  const { t } = useApp();
  const quantity = useQuantity();
  return (stock: number, unit: Unit) => (stock > 0 ? t("stock_left", { amount: quantity.show(stock, unit) })
    : stock === 0 ? t("stock_none") : `${t("stock_none")} (${quantity.show(stock, unit)})`);
}

/** Boxes and loose units are written apart and added up. */
export function useAmount(unit: Unit, presentations: readonly Presentation[]) {
  const { t } = useApp();
  const quantity = useQuantity();
  const [texts, setTexts] = useState<Record<string, string>>({});
  const parts = [
    ...presentations.filter((item) => item.units > QUANTITY_SCALE).map((item) => ({
      key: item.id, units: item.units, label: t("presentation_holds", { name: item.name, amount: quantity.show(item.units, unit) }),
    })),
    { key: "", units: QUANTITY_SCALE, label: t(`unit_${unit}` as MessageKey) },
  ];
  const values = parts.map((part) => {
    const text = texts[part.key]?.trim() ?? "";
    if (!text) return 0;
    const value = quantity.read(text);
    return value === null || value > MAX_STOCK ? null : stockQuantity(value, part.units);
  });
  const written = parts.some((part) => texts[part.key]?.trim());
  const sum = values.reduce<number | null>((all, value) => (all === null || value === null ? null : all + value), 0);
  const total = sum !== null && isStockAmount(sum) ? sum : null;
  /** The label replaces the name of the unit when there is only one field. */
  const fields = (label: MessageKey, checked: boolean, needed: (total: number) => boolean) => (
    <div className="pair">
      {parts.map((part, n) => (
        <TextField key={part.key} label={parts.length > 1 ? part.label : t(label)} aside={parts.length > 1 || unit === "unit" ? undefined : part.label}
          inputMode="decimal" data-start={n ? undefined : ""} value={texts[part.key] ?? ""} onText={(text) => setTexts({ ...texts, [part.key]: text })}
          error={checked && (values[n] === null || total === null || !written || !needed(total)) && t("issue_stock_quantity", { example: quantity.write(12_000) })} />
      ))}
    </div>
  );
  return { total: written ? total : null, fields };
}

const TITLES: Record<StockAction, MessageKey> = { received: "stock_received", house: "stock_house", waste: "stock_waste", set: "stock_set" };
const HINTS: Record<StockAction, MessageKey> = { received: "stock_received_hint", house: "stock_house_hint", waste: "stock_waste_hint", set: "stock_set_hint" };

/** Writes down one movement. A product without stock starts to have it here. */
export function StockMoveDialog({ product, action, onClose, onSaved }: {
  product: Product; action: StockAction; onClose(): void; onSaved(): void;
}) {
  const { store, t, notify } = useApp();
  const [presentations, setPresentations] = useState<Presentation[] | null>(null);
  useEffect(() => {
    store.presentations(product.id).then(setPresentations, (error: unknown) => { console.error(error); notify("error_load", true); onClose(); });
  }, [store, product.id]);
  // Drawn once everything is known, so the first field gets the cursor.
  return presentations && <MoveForm product={product} action={product.stock === null ? "set" : action} presentations={presentations} onClose={onClose} onSaved={onSaved} title={t(product.stock === null ? "stock_track" : TITLES[action])} />;
}

function MoveForm({ product, action, presentations, title, onClose, onSaved }: {
  product: Product; action: StockAction; presentations: Presentation[]; title: string; onClose(): void; onSaved(): void;
}) {
  const { store, t, notify, uses } = useApp();
  const { saving, run } = useSaving();
  const quantity = useQuantity();
  const id = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const amount = useAmount(product.unit, presentations);
  const [reason, setReason] = useState<WasteReason>("damaged");
  const [note, setNote] = useState("");
  const [expires, setExpires] = useState("");
  const canExpire = uses("expiry") && (action === "received" || (action === "set" && product.stock === null));
  const [checked, setChecked] = useState(false);
  const move = action === "set" ? null
    : { productId: product.id, kind: action, reason: action === "waste" ? reason : null, note, quantity: amount.total ?? 0, expires: canExpire && expires ? expires : null };
  const issues = move ? checkStockMove(move) : {};
  const now = product.stock ?? 0;
  const next = amount.total === null ? null : action === "set" ? amount.total : now + (action === "received" ? 1 : -1) * amount.total;

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (amount.total === null || Object.keys(issues).length) return focusFirstError(form.current);
    void run(async () => {
      if (move) await store.stock.move(id, move);
      else await store.stock.set(id, product.id, amount.total!, note, canExpire && expires ? expires : null);
      notify("saved");
      onSaved();
    });
  }
  return (
    <Modal title={title} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <p><strong>{product.name}</strong><br /><span className="muted">{t(product.stock === null ? "stock_not_tracked" : HINTS[action])}</span></p>
        {amount.fields(action === "set" ? "stock_now" : "quantity", checked, (total) => action === "set" || total > 0)}
        {canExpire && <TextField label={t("expiry_day")} aside={t("optional")} type="date" value={expires} onText={setExpires} />}
        {action === "waste" && (
          <SelectField label={t("reason")} value={reason} onText={(value) => setReason(value as WasteReason)}
            options={WASTE_REASONS.map((value) => ({ value, label: t(`waste_${value}`) }))} />
        )}
        {product.stock !== null && (
          <TextField label={t("note")} aside={reason === "other" && action === "waste" ? undefined : t("optional")} maxLength={200} value={note} onText={setNote}
            error={checked && issues.note && t(issueKey(issues.note))} />
        )}
        {product.stock !== null && next !== null && (
          <p className="profit" aria-live="polite">{t("stock_will_be", { now: quantity.show(now, product.unit), next: quantity.show(next, product.unit) })}</p>
        )}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button>
        </div>
      </form>
    </Modal>
  );
}

export function useMoveName() {
  const { t } = useApp();
  return ({ kind, reason, saleNumber, supplier }: StockMovement) => (kind === "sale" || kind === "refund" || kind === "combo" ? t(`move_${kind}`, { number: saleNumber ?? "" })
    : kind === "purchase" && supplier ? `${t("move_purchase")} · ${supplier}` : kind === "waste" && reason ? `${t("move_waste")} · ${t(`waste_${reason}`)}` : t(`move_${kind}` as MessageKey));
}

const PAGE = 20;

/** The stock of one product, what can be done with it and everything that moved it. */
export function StockDialog({ product: initial, onClose, onChanged }: { product: Product; onClose(): void; onChanged(product: Product): void }) {
  const { store, t, notify, allow, uses } = useApp();
  const { dateTime } = useDates();
  const quantity = useQuantity();
  const stockText = useStockText();
  const moveName = useMoveName();
  const [product, setProduct] = useState(initial);
  const [moves, setMoves] = useState<StockMovement[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [action, setAction] = useState<StockAction | null>(null);
  const [showDates, setShowDates] = useState(false);

  const load = useCallback(() => store.stock.history(initial.id, limit + 1).then(setMoves, (error: unknown) => { console.error(error); notify("error_load", true); }), [store, initial.id, limit, notify]);
  useEffect(() => void load(), [load]);
  async function saved() {
    setAction(null);
    const fresh = await store.getProduct(product.id);
    if (fresh) { setProduct(fresh); onChanged(fresh); }
    await load();
  }

  // Going back from what there is now gives what was left after each movement.
  let left = product.stock ?? 0;
  const rows = (moves ?? []).slice(0, limit).map((move) => {
    const after = left;
    left -= move.quantity;
    return { ...move, after };
  });
  return (
    <>
      <Modal wide title={product.name} onClose={onClose}>
        {product.stock === null ? <p>{t("stock_not_tracked")}</p> : (
          <div className="amount-box">
            <b className={product.stock <= 0 ? "loss" : undefined}>{stockText(product.stock, product.unit)}</b>
            {product.reserved > 0 && <span>{t("stock_reserved", { amount: quantity.show(product.reserved, product.unit), free: quantity.show(product.stock - product.reserved, product.unit) })}</span>}
            {product.minStock !== null && <span className="muted">{t("stock_min_show", { amount: quantity.show(product.minStock, product.unit) })}</span>}
          </div>
        )}
        <div className="cash-actions">
          {(product.stock === null ? ["set"] as const : ["received", "house", "waste", "set"] as const).map((one) => (
            <button key={one} type="button" className={one === "received" ? "button primary" : "button"} onClick={() => void allow("stock").then((yes) => { if (yes) setAction(one); })}>{t(product.stock === null ? "stock_track" : TITLES[one])}</button>
          ))}
          {uses("expiry") && product.stock !== null && <button type="button" className="button" onClick={() => setShowDates(true)}>{t("expiry_dates")}</button>}
        </div>
        {moves && (
          <div>
            <h3>{t("stock_history")}</h3>
            {!rows.length && <p className="muted">{t("stock_history_empty")}</p>}
            {rows.map((move) => (
              <div className="detail-row" key={move.id}>
                <span>{moveName(move)}<br /><small className="muted">{[move.by, dateTime(move.createdAt), move.note].filter(Boolean).join(" · ")}</small></span>
                <span className="differences"><b className={move.quantity < 0 ? "loss" : "good"}>{move.quantity > 0 && "+"}{quantity.show(move.quantity, move.unit)}</b>
                  {product.stock !== null && <small className="muted">{t("move_balance", { amount: quantity.show(move.after, move.unit) })}</small>}</span>
              </div>
            ))}
            {moves.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
          </div>
        )}
        <div className="actions"><button type="button" className="button" onClick={onClose}>{t("close")}</button></div>
      </Modal>
      {showDates && <ExpiryDialog product={product} onClose={() => setShowDates(false)} onChanged={() => void saved()} />}
      {action && <StockMoveDialog product={product} action={action} onClose={() => setAction(null)} onSaved={() => void saved()} />}
    </>
  );
}

/** Finds the product a movement is for, by name, by code or with the camera. */
export function ProductPicker({ title, stocked, onPick, onClose, onUnknown, onCreate }: {
  title: string;
  /** Leaves out combos, which are not bought, counted or put inside others. */
  stocked?: boolean;
  onPick(product: Product): void; onClose(): void; onUnknown(code: string): void; onCreate?(): void;
}) {
  const { store, t } = useApp();
  const { text, list, failed, load, scroller, end, search } = useProductList({ stocked });
  const stockText = useStockText();
  async function scanned(code: string) {
    const found = await store.findByCode(code);
    if (stocked && found?.product.comboCount) return t("combo_not_here");
    if (found) onPick(found.product);
    else onUnknown(code);
    return null;
  }
  return (
    <Modal wide title={title} onClose={onClose}>
      <div className="search-row">
        <input className="input" type="search" data-start="" placeholder={t("product_search")} aria-label={t("product_search")} value={text} autoComplete="off" onChange={(event) => search(event.target.value)} />
        <ScanButton onCode={scanned} />
      </div>
      <div className="picker" ref={scroller}>
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>}
        {!failed && list?.items.map((product) => (
          <button type="button" key={product.id} className="product-row" onClick={() => onPick(product)}>
            <ProductPhoto size="small" product={product} color={undefined} name={product.name} />
            <span><strong>{product.name}</strong>{product.code && <small>{product.code}</small>}</span>
            <span className="numbers muted">{product.stock !== null && stockText(product.stock, product.unit)}</span>
          </button>
        ))}
        {!failed && list && !list.items.length && <div className="empty"><p>{t(list.any ? "products_not_found" : "products_empty_title")}</p></div>}
        <div ref={end} />
      </div>
      <div className="actions">
        {onCreate && <button type="button" className="button" onClick={onCreate}><Icon name="plus" />{t("product_new")}</button>}
        <button type="button" className="button" onClick={onClose}>{t(onCreate ? "close" : "cancel")}</button>
      </div>
    </Modal>
  );
}
