import { useCallback, useEffect, useState } from "react";
import type { Product } from "@cruzventa/core";
import type { StockCount as Count, StockMovement } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { useApp } from "../context.tsx";
import { useQuantity } from "../quantity.ts";
import { QuickProductDialog } from "./SellDialogs.tsx";
import { StartCountDialog, StockCount } from "./StockCount.tsx";
import { ProductPicker, StockDialog, StockMoveDialog, useMoveName, useStockText, type StockAction } from "./StockDialogs.tsx";

const PAGE = 20;
type Moving = Exclude<StockAction, "set">;
type Dialog =
  | { kind: "pick"; action: Moving } | { kind: "move"; action: Moving; product: Product } | { kind: "create"; action: Moving; code: string }
  | { kind: "detail"; product: Product } | { kind: "count" };

/** What came in, what went out without being sold, what is running out, and the counts. */
export function Inventory() {
  const { store, t, allow, go, uses } = useApp();
  const { dateTime } = useDates();
  const quantity = useQuantity();
  const stockText = useStockText();
  const moveName = useMoveName();
  const [limits, setLimits] = useState({ low: PAGE, moves: PAGE });
  const [data, setData] = useState<{ low: Product[]; lowTotal: number; moves: StockMovement[]; count: Count | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [counting, setCounting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [low, lowTotal, moves, count] = await Promise.all([
        store.listProducts({ low: true, limit: limits.low }), store.countProducts({ low: true }), store.stock.recent(limits.moves + 1), store.stock.currentCount(),
      ]);
      setData({ low, lowTotal, moves, count });
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store, limits]);
  useEffect(() => void load(), [load]);

  const start = (next: () => void) => void allow("stock").then((yes) => { if (yes) next(); });

  async function moved(product: Product, action: Moving) {
    // Only what there is was written: what was used or wasted comes now. Goods that arrived are already in that number.
    const fresh = product.stock === null && action !== "received" ? await store.getProduct(product.id).catch(() => null) : null;
    setDialog(fresh ? { kind: "move", action, product: fresh } : { kind: "pick", action });
    void load();
  }

  if (failed) return <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>;
  if (!data) return <div className="empty muted">{t("loading_short")}</div>;
  if (counting && data.count) {
    const leave = () => { setCounting(false); void load(); };
    return <StockCount count={data.count} onClose={leave} onDone={leave} />;
  }
  return (
    <div className="page">
      <div className="stack narrow">
        <h1 tabIndex={-1}>{t("nav_stock")}</h1>
        <section className="panel stack">
          <button type="button" className="button primary large" onClick={() => start(() => setDialog({ kind: "pick", action: "received" }))}>{t("stock_received")}</button>
          <div className="cash-actions">
            {uses("expiry") && <button type="button" className="button" onClick={() => go("expiry")}>{t("expiry")}</button>}
            {uses("bills") && <button type="button" className="button" onClick={() => go("bills", "buy")}>{t("purchase_write")}</button>}
            <button type="button" className="button" onClick={() => start(() => setDialog({ kind: "pick", action: "house" }))}>{t("stock_house")}</button>
            <button type="button" className="button" onClick={() => start(() => setDialog({ kind: "pick", action: "waste" }))}>{t("stock_waste")}</button>
            {!data.count && <button type="button" className="button" onClick={() => start(() => setDialog({ kind: "count" }))}>{t("count_start")}</button>}
          </div>
          {data.count && (
            <div className="notice">
              <span>{t("count_going", { counted: data.count.counted, total: data.count.total })}</span>
              <button type="button" className="button" onClick={() => start(() => setCounting(true))}>{t("count_continue")}</button>
            </div>
          )}
        </section>
        <section className="stack">
          <h2>{data.lowTotal ? t("stock_low_count", { count: data.lowTotal }) : t("stock_low")}</h2>
          {!data.low.length && <p className="muted">{t("stock_low_empty")}</p>}
          {data.low.length > 0 && (
            <div className="panel flush">
              {data.low.map((product) => (
                <button type="button" key={product.id} className="sale-row" onClick={() => setDialog({ kind: "detail", product })}>
                  <span><strong>{product.name}</strong>{product.minStock !== null && <small>{t("stock_min_show", { amount: quantity.show(product.minStock, product.unit) })}</small>}{product.reserved > 0 && <small>{t("stock_reserved", { amount: quantity.show(product.reserved, product.unit), free: quantity.show(product.stock! - product.reserved, product.unit) })}</small>}</span>
                  <b className={product.stock! <= 0 ? "loss" : undefined}>{stockText(product.stock!, product.unit)}</b>
                </button>
              ))}
            </div>
          )}
          {data.low.length < data.lowTotal && <button type="button" className="button" onClick={() => setLimits({ ...limits, low: limits.low + PAGE })}>{t("show_more")}</button>}
        </section>
        <section className="stack">
          <h2>{t("stock_recent")}</h2>
          {!data.moves.length && <p className="muted">{t("stock_history_empty")}</p>}
          {data.moves.length > 0 && (
            <div className="panel">
              {data.moves.slice(0, limits.moves).map((move) => (
                <div className="detail-row" key={move.id}>
                  <span>{move.name}<br /><small className="muted">{[moveName(move), move.by, dateTime(move.createdAt), move.note].filter(Boolean).join(" · ")}</small></span>
                  <b className={move.quantity < 0 ? "loss" : "good"}>{move.quantity > 0 && "+"}{quantity.show(move.quantity, move.unit)}</b>
                </div>
              ))}
            </div>
          )}
          {data.moves.length > limits.moves && <button type="button" className="button" onClick={() => setLimits({ ...limits, moves: limits.moves + PAGE })}>{t("show_more")}</button>}
          <p className="field-note">{t("stock_recent_hint")}</p>
        </section>
      </div>
      {dialog?.kind === "pick" && (
        <ProductPicker stocked title={t(`stock_${dialog.action}`)} onClose={() => setDialog(null)}
          onPick={(product) => setDialog({ kind: "move", action: dialog.action, product })} onUnknown={(code) => setDialog({ kind: "create", action: dialog.action, code })} />
      )}
      {dialog?.kind === "create" && (
        <QuickProductDialog name="" code={dialog.code} categoryId={null} save={t("save")} onClose={() => setDialog({ kind: "pick", action: dialog.action })}
          onSaved={(product) => setDialog({ kind: "move", action: dialog.action, product })} />
      )}
      {/* Back to the list after each one: goods usually arrive together. */}
      {dialog?.kind === "move" && (
        <StockMoveDialog key={String(dialog.product.stock)} product={dialog.product} action={dialog.action} onClose={() => setDialog({ kind: "pick", action: dialog.action })}
          onSaved={() => { void moved(dialog.product, dialog.action); }} />
      )}
      {dialog?.kind === "detail" && <StockDialog product={dialog.product} onClose={() => setDialog(null)} onChanged={() => void load()} />}
      {dialog?.kind === "count" && <StartCountDialog onClose={() => setDialog(null)} onStarted={(count) => { setData({ ...data, count }); setDialog(null); setCounting(true); }} />}
    </div>
  );
}
