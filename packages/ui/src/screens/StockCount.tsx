import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Category, Presentation } from "@cruzventa/core";
import type { CountDifference, CountItem, StockCount as Count } from "@cruzventa/db";
import { Modal, Segments, SelectField } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { focusFirstError, useSaving } from "../form.ts";
import { useQuantity } from "../quantity.ts";
import { ScanButton } from "./Scanner.tsx";
import { useSaveId } from "./ShiftDialogs.tsx";
import { useAmount } from "./StockDialogs.tsx";

export function StartCountDialog({ onClose, onStarted }: { onClose(): void; onStarted(count: Count): void }) {
  const { store, t, notify } = useApp();
  const { saving, run } = useSaving();
  const id = useSaveId();
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [includeNew, setIncludeNew] = useState(false);
  useEffect(() => { store.listCategories().then(setCategories, () => notify("error_load", true)); }, [store, notify]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => onStarted(await store.stock.startCount(id, categoryId || null, includeNew)));
  }
  return (
    <Modal title={t("count_title")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="muted">{t("count_start_body")}</p>
        <SelectField label={t("count_what")} value={categoryId} onText={setCategoryId}
          options={[{ value: "", label: t("count_all") }, ...categories.map((category) => ({ value: category.id, label: category.name }))]} />
        <label className="check">
          <input type="checkbox" checked={includeNew} onChange={(event) => setIncludeNew(event.target.checked)} />
          <span>{t("count_include_new")}<br /><small className="muted">{t("count_include_new_hint")}</small></span>
        </label>
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t("count_begin")}</button>
        </div>
      </form>
    </Modal>
  );
}

const PAGE = 60;

/** Counting the shelves. What should be there is shown only in the review. */
export function StockCount({ count: initial, onClose, onDone }: { count: Count; onClose(): void; onDone(): void }) {
  const { store, t, notify, ask } = useApp();
  const { run } = useSaving();
  const quantity = useQuantity();
  const [count, setCount] = useState(initial);
  const [view, setView] = useState<"pending" | "all">("pending");
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [items, setItems] = useState<CountItem[] | null>(null);
  const [picked, setPicked] = useState<{ item: CountItem; follow: boolean } | null>(null);
  const [review, setReview] = useState<CountDifference[] | null>(null);
  const request = useRef(0);
  useBack(true, onClose);

  const load = useCallback(async () => {
    const mine = ++request.current;
    try {
      const [found, now] = await Promise.all([store.stock.countItems(initial.id, { text, pending: view === "pending", limit: limit + 1 }), store.stock.currentCount()]);
      if (mine !== request.current) return;
      setItems(found);
      if (now) setCount(now);
    } catch (error) {
      console.error(error);
      notify("error_load", true);
    }
  }, [store, initial.id, text, view, limit, notify]);
  useEffect(() => void load(), [load]);

  const pick = (item: CountItem, follow: boolean) => setPicked({ item, follow });
  async function scanned(code: string) {
    const found = await store.findByCode(code);
    const item = found && (await store.stock.countItems(initial.id, { text: found.product.name, limit: 500 })).find((one) => one.productId === found.product.id);
    if (!item) return t("scan_unknown", { code });
    pick(item, false);
    return null;
  }
  function saved() {
    const { item, follow } = picked!;
    const at = items?.findIndex((one) => one.productId === item.productId) ?? -1;
    const next = follow && at >= 0 ? items!.slice(at + 1).find((one) => one.counted === null) : undefined;
    setPicked(next ? { item: next, follow } : null);
    void load();
  }
  const openReview = () => run(async () => setReview(await store.stock.differences(initial.id)));
  const apply = () => run(async () => { await store.stock.finishCount(initial.id); notify("count_applied"); onDone(); });
  async function discard() {
    if (!(await ask({ title: t("count_discard_title"), body: t("count_discard_body"), yes: t("count_discard"), no: t("count_continue"), danger: true }))) return;
    await run(async () => { await store.stock.discardCount(initial.id); onDone(); });
  }

  return (
    <div className="page">
      <div className="stack narrow">
        <div className="row">
          <div>
            <h1 tabIndex={-1}>{t("count_title")}</h1>
            <p className="muted" aria-live="polite">{[count.categoryName ?? t("count_all"), t("count_progress", { counted: count.counted, total: count.total })].join(" · ")}</p>
          </div>
          <button type="button" className="button" onClick={onClose}>{t("back")}</button>
        </div>
        <progress max={Math.max(1, count.total)} value={count.counted} aria-label={t("count_title")} />
        <div className="search-row">
          <input className="input" type="search" placeholder={t("product_search")} aria-label={t("product_search")} value={text} autoComplete="off"
            onChange={(event) => { setText(event.target.value); setLimit(PAGE); }} />
          <ScanButton onCode={scanned} />
        </div>
        <Segments label={t("products")} value={view} onPick={(next) => { setView(next); setLimit(PAGE); }}
          options={[{ value: "pending", label: t("count_pending") }, { value: "all", label: t("count_everything") }]} />
        {items && (
          <div className="panel flush">
            {items.slice(0, limit).map((item) => (
              <button type="button" key={item.productId} className="sale-row" onClick={() => pick(item, true)}>
                <span><strong>{item.name}</strong>{item.code && <small>{item.code}</small>}</span>
                <span className={item.counted === null ? "muted" : "good"}>{item.counted === null ? t("count_not_yet") : t("count_counted", { amount: quantity.show(item.counted, item.unit) })}</span>
              </button>
            ))}
            {!items.length && <div className="empty"><p>{t(text.trim() ? "products_not_found" : count.total ? "count_done_all" : "count_nothing")}</p></div>}
          </div>
        )}
        {items && items.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
        <button type="button" className="button primary large" aria-disabled={!count.counted} onClick={() => { if (count.counted) void openReview(); }}>{t("count_review")}</button>
        <button type="button" className="button danger" onClick={() => void discard()}>{t("count_discard")}</button>
      </div>
      {picked && <CountDialog key={picked.item.productId} countId={initial.id} item={picked.item} onClose={() => setPicked(null)} onSaved={saved} />}
      {review && (
        <Modal wide title={t("count_review_title")} onClose={() => setReview(null)}>
          {!review.length && <p>{t("count_review_none")}</p>}
          {review.length > 0 && (
            <div>
              {review.map((row) => (
                <div className="detail-row" key={row.productId}>
                  <span>{row.name}<br /><small className="muted">{t("count_review_row", { expected: quantity.show(row.expected, row.unit), counted: quantity.show(row.counted, row.unit) })}</small></span>
                  <b className={row.counted < row.expected ? "loss" : "good"}>{row.counted > row.expected && "+"}{quantity.show(row.counted - row.expected, row.unit)}</b>
                </div>
              ))}
            </div>
          )}
          {count.counted < count.total && <p className="notice">{t("count_review_pending", { count: count.total - count.counted })}</p>}
          <div className="actions">
            <button type="button" className="button" onClick={() => setReview(null)}>{t("count_continue")}</button>
            <button type="button" className="button primary" onClick={() => void apply()}>{t("count_apply")}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function CountDialog({ countId, item, onClose, onSaved }: { countId: string; item: CountItem; onClose(): void; onSaved(): void }) {
  const { store, notify } = useApp();
  const [presentations, setPresentations] = useState<Presentation[] | null>(null);
  useEffect(() => {
    store.presentations(item.productId).then(setPresentations, (error: unknown) => { console.error(error); notify("error_load", true); onClose(); });
  }, [store, item.productId]);
  return presentations && <CountForm countId={countId} item={item} presentations={presentations} onClose={onClose} onSaved={onSaved} />;
}

function CountForm({ countId, item, presentations, onClose, onSaved }: {
  countId: string; item: CountItem; presentations: Presentation[]; onClose(): void; onSaved(): void;
}) {
  const { store, t } = useApp();
  const { saving, run } = useSaving();
  const quantity = useQuantity();
  const form = useRef<HTMLFormElement>(null);
  const amount = useAmount(item.unit, presentations);
  const [checked, setChecked] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (amount.total === null) return focusFirstError(form.current);
    void run(async () => { await store.stock.countItem(countId, item.productId, amount.total!); onSaved(); });
  }
  return (
    <Modal title={item.name} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        {item.counted !== null && <p className="muted">{t("count_counted", { amount: quantity.show(item.counted, item.unit) })}</p>}
        {amount.fields("count_how_many", checked, () => true)}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("close")}</button>
          <button className="button primary" aria-disabled={saving}>{t("count_save_next")}</button>
        </div>
      </form>
    </Modal>
  );
}
