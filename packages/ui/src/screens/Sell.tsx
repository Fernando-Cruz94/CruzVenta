import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  dueInSecond, formatMoney, formatScaled, lineAmounts, QUANTITY_SCALE, saleAmounts,
  type Business, type Category, type CategoryColor, type Product, type Tax,
} from "@cruzventa/core";
import type { OpenLine } from "@cruzventa/db";
import { Icon } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { useSaving } from "../form.ts";
import type { Translate } from "../i18n/index.ts";
import { useProductList } from "../productList.ts";
import { CategoryBar } from "./CategoryBar.tsx";
import { useOpenSales } from "./openSales.ts";
import { Pay } from "./Pay.tsx";
import { ProductPhoto } from "./ProductPhoto.tsx";
import { OpenShiftDialog } from "./ShiftDialogs.tsx";
import { ForgottenShift } from "./Notices.tsx";
import { FreePriceDialog, QuantityDialog, QuickProductDialog } from "./SellDialogs.tsx";

type Dialog = { kind: "free" } | { kind: "product" } | { kind: "quantity"; line: OpenLine } | { kind: "pay" } | { kind: "shift" };

export function Sell() {
  const { store, business, shift, t, notify, ask } = useApp();
  const { text, categoryId, list, failed, load, scroller, end, search, pickCategory } = useProductList();
  const { sales, active, failed: salesFailed, load: loadSales, addProduct, addFree, setQuantity, pick, start, drop } = useOpenSales();
  const [catalog, setCatalog] = useState<{ categories: Category[]; taxes: Tax[] } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  /** Small screens show the sale over the products. */
  const [ticketOpen, setTicketOpen] = useState(false);
  const { run } = useSaving();
  useBack(ticketOpen, () => setTicketOpen(false));

  const loadCatalog = useCallback(() => Promise.all([store.listCategories(), store.listTaxes()]).then(
    ([categories, taxes]) => setCatalog({ categories, taxes }), (error: unknown) => { console.error(error); notify("error_load", true); }), [store, notify]);
  useEffect(() => void loadCatalog(), [loadCatalog]);

  const colors = useMemo(() => new Map(catalog?.categories.map((c) => [c.id, c.color])), [catalog]);
  const taxes = useMemo(() => new Map(catalog?.taxes.map((tax) => [tax.id, tax])), [catalog]);
  const add = useCallback((product: Product) => addProduct(product, taxes.get(product.taxId ?? "")), [addProduct, taxes]);

  /** Enter adds the product with that exact code, or the only one found. */
  async function onEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    const typed = event.currentTarget.value.trim();
    if (!typed) return;
    await run(async () => {
      const product = await store.findToSell(typed);
      if (!product) return;
      if (add(product)) search("");
    });
  }
  async function discard() {
    if (!active) return;
    if (active.lines.length && !(await ask({
      title: t("sale_discard_title", { slot: active.slot }), body: t("sale_discard_body"), yes: t("sale_discard"), danger: true,
    }))) return;
    await run(async () => { await store.sales.discardOpen(active.id); drop(active.id); setTicketOpen(false); });
  }

  if (failed || salesFailed) {
    return (
      <div className="empty"><p>{t("error_load")}</p>
        <button type="button" className="button" onClick={() => { void load(); void loadSales(); void loadCatalog(); }}>{t("retry")}</button></div>
    );
  }
  // Without the taxes a total could be wrong, so nothing can be tapped yet.
  if (!list || !sales || !active || !catalog) return <div className="empty muted">{t("loading_short")}</div>;

  const { total } = saleAmounts(active.lines, business.pricesIncludeTax);
  const money = (amount: number) => formatMoney(amount, business.baseCurrency, business.numberFormat, business.secondCurrency);
  const second = dueInSecond(total, business);
  const units = active.lines.reduce((sum, line) => sum + line.quantity, 0) / QUANTITY_SCALE;

  return (
    <div className="sell">
      <section className="sell-work">
        <h1 className="hidden-text" tabIndex={-1}>{t("nav_sell")}</h1>
        <ForgottenShift link />
        <div className="tabs">
          {sales.map((sale) => (
            <button key={sale.id} type="button" className="button" aria-pressed={sale.id === active.id} onClick={() => pick(sale.id)}>
              {t("sale_tab", { slot: sale.slot })}
            </button>
          ))}
          <button type="button" className="button icon-only" aria-label={t("sale_open_another")} onClick={start}><Icon name="plus" /></button>
        </div>
        <div className="sell-tools">
          <input className="input" type="search" enterKeyHint="done" placeholder={t("product_search")} aria-label={t("product_search")} value={text} autoComplete="off"
            onChange={(event) => search(event.target.value)} onKeyDown={(event) => void onEnter(event)} />
          <button type="button" className="button" onClick={() => setDialog({ kind: "free" })}>{t("free_price")}</button>
          <button type="button" className="button" onClick={() => setDialog({ kind: "product" })}>{t("product_new")}</button>
        </div>
        <CategoryBar categories={catalog.categories} value={categoryId} onPick={pickCategory} />
        <div className="tiles-box" ref={scroller}>
          <div className="tiles">
            {list.items.map((product) => (
              <Tile key={product.id} product={product} color={colors.get(product.categoryId ?? "")} onAdd={add} business={business} />
            ))}
          </div>
          {!list.items.length && (list.any
            ? (
              <div className="empty"><p>{t("products_not_found")}</p>
                {text.trim() && <button type="button" className="button" onClick={() => setDialog({ kind: "product" })}>{t("product_create_named", { name: text.trim() })}</button>}</div>
            )
            : <div className="empty"><h2>{t("products_empty_title")}</h2><p className="muted">{t("sell_empty_body")}</p></div>)}
          <div ref={end} />
        </div>
        <button type="button" className="button primary large ticket-bar" onClick={() => setTicketOpen(true)}>
          {t("sale_see", { units: units, total: money(total) })}
        </button>
      </section>

      <aside className={ticketOpen ? "ticket open" : "ticket"} aria-label={t("sale_tab", { slot: active.slot })}>
        <div className="row">
          <h2>{t("sale_tab", { slot: active.slot })}</h2>
          <div className="row">
            {(active.lines.length > 0 || sales.length > 1) && <button type="button" className="button" onClick={() => void discard()}>{t("sale_discard")}</button>}
            <button type="button" className="button icon-only ticket-close" aria-label={t("close")} onClick={() => setTicketOpen(false)}><Icon name="close" /></button>
          </div>
        </div>
        <Lines lines={active.lines} saleId={active.id} business={business} t={t} onQuantity={setQuantity} onType={(line) => setDialog({ kind: "quantity", line })} />
        <div className="ticket-total" aria-live="polite">
          <span>{t("total")}</span>
          <b>{money(total)}</b>
          {second !== null && <span className="muted">{formatMoney(second, business.secondCurrency!, business.numberFormat, business.baseCurrency)}</span>}
        </div>
        <button type="button" className="button primary large" aria-disabled={!active.lines.length}
          onClick={() => (active.lines.length ? setDialog({ kind: shift ? "pay" : "shift" }) : notify("sale_empty_warning"))}>{t("charge")}</button>
      </aside>

      {dialog?.kind === "free" && (
        <FreePriceDialog taxes={catalog.taxes} onClose={() => setDialog(null)}
          onAdd={(name, price, tax) => { if (addFree(name, price, tax)) setDialog(null); }} />
      )}
      {dialog?.kind === "product" && (
        <QuickProductDialog name={list.items.length ? "" : text.trim()} categoryId={categoryId} onClose={() => setDialog(null)}
          onSaved={(product) => { add(product); setDialog(null); if (text) search(""); else void load(); }} />
      )}
      {dialog?.kind === "quantity" && (
        <QuantityDialog line={dialog.line} onClose={() => setDialog(null)}
          onSave={(quantity) => { if (setQuantity(dialog.line.id, quantity)) setDialog(null); }} />
      )}
      {dialog?.kind === "shift" && <OpenShiftDialog intro={t("shift_open_first")} onClose={() => setDialog(null)} onOpened={() => setDialog({ kind: "pay" })} />}
      {dialog?.kind === "pay" && (
        <Pay sale={active} total={total} onClose={() => setDialog(null)} onChanged={() => { setDialog(null); void loadSales(); void load(); }}
          onNext={(id) => { drop(id); start(); setDialog(null); setTicketOpen(false); if (text) search(""); }} />
      )}
    </div>
  );
}

/** Drawn again only when its own product changes, so long lists stay fast. */
const Tile = memo(function Tile({ product, color, onAdd, business }: {
  product: Product; color: CategoryColor | undefined; onAdd(product: Product): void; business: Business;
}) {
  return (
    <button type="button" className="tile" onClick={() => onAdd(product)}>
      <ProductPhoto size="tile" product={product} color={color} name={product.name} />
      <span className="tile-text">
        <span>{product.name}</span>
        <b>{formatMoney(product.price, business.baseCurrency, business.numberFormat, business.secondCurrency)}</b>
      </span>
    </button>
  );
});

function Lines({ lines, saleId, business, t, onQuantity, onType }: {
  lines: OpenLine[]; saleId: string; business: Business; t: Translate;
  onQuantity(id: string, quantity: number): void; onType(line: OpenLine): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const before = useRef({ saleId, count: lines.length });
  useEffect(() => {
    // A new line goes last: bring it into view.
    if (before.current.saleId === saleId && lines.length > before.current.count) box.current?.scrollTo(0, box.current.scrollHeight);
    before.current = { saleId, count: lines.length };
  }, [saleId, lines.length]);
  const money = (amount: number) => formatMoney(amount, business.baseCurrency, business.numberFormat, business.secondCurrency);

  return (
    <div className="ticket-lines" ref={box}>
      {!lines.length && <p className="empty muted">{t("sale_empty")}</p>}
      {lines.map((line) => (
        <div className="ticket-line" key={line.id}>
          <span className="ticket-name">{line.name}</span>
          <b>{money(lineAmounts(line, business.pricesIncludeTax).total)}</b>
          <span className="muted">{money(line.price)}{line.taxRate > 0 && !business.pricesIncludeTax && ` + ${line.taxName}`}</span>
          <span className="quantity">
            <button type="button" aria-label={t(line.quantity > QUANTITY_SCALE ? "quantity_less" : "quantity_remove", { name: line.name })} onClick={() => onQuantity(line.id, line.quantity - QUANTITY_SCALE)}><Icon name="minus" /></button>
            <button type="button" className="quantity-number" aria-label={t("quantity_change", { name: line.name, units: line.quantity / QUANTITY_SCALE })} onClick={() => onType(line)}>
              {formatScaled(line.quantity, 3, business.numberFormat, { minDecimals: 0 })}
            </button>
            <button type="button" aria-label={t("quantity_more", { name: line.name })} onClick={() => onQuantity(line.id, line.quantity + QUANTITY_SCALE)}><Icon name="plus" /></button>
          </span>
        </div>
      ))}
    </div>
  );
}
