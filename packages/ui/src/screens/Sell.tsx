import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  discountAmount, dueInSecond, formatMoney, formatScaled, lineAmounts, looksLikeBarcode, QUANTITY_SCALE, saleAmounts, sellsParts, TAX_DECIMALS,
  type Business, type Category, type CategoryColor, type Presentation, type Product, type Tax,
} from "@cruzventa/core";
import type { OpenLine } from "@cruzventa/db";
import { Icon } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { useSaving } from "../form.ts";
import type { Translate } from "../i18n/index.ts";
import { useProductList } from "../productList.ts";
import { useQuantity } from "../quantity.ts";
import { CategoryBar } from "./CategoryBar.tsx";
import { SaleInfoDialog } from "./CustomerDialogs.tsx";
import { DiscountDialog } from "./DiscountDialog.tsx";
import { takenBy, useOpenSales } from "./openSales.ts";
import { Pay } from "./Pay.tsx";
import { ProductPhoto } from "./ProductPhoto.tsx";
import { OpenShiftDialog } from "./ShiftDialogs.tsx";
import { ForgottenShift } from "./Notices.tsx";
import { ScanButton } from "./Scanner.tsx";
import { FreePriceDialog, lineName, PresentationChoice, QuantityDialog, QuickProductDialog } from "./SellDialogs.tsx";
import { useStockText } from "./StockDialogs.tsx";

type Dialog = { kind: "free" } | { kind: "product"; code?: string } | { kind: "choose"; product: Product } | { kind: "quantity"; line: OpenLine } | { kind: "pay" } | { kind: "shift" } | { kind: "discount" } | { kind: "info" };

export function Sell() {
  const { store, business, shift, t, notify, ask, can, allow, uses } = useApp();
  const hasStock = uses("stock");
  const { text, categoryId, list, failed, load, scroller, end, search, pickCategory } = useProductList();
  const { sales, active, failed: salesFailed, load: loadSales, addProduct, addFree, setQuantity, setDiscount, setInfo, pick, start, drop } = useOpenSales();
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
  /** Undefined asks for the presentation, when there is something to choose. */
  const add = useCallback((product: Product, presentation?: Presentation | null) => {
    if (presentation === undefined && product.presentationCount > 0) {
      setDialog({ kind: "choose", product });
      return true;
    }
    const lines = addProduct(product, taxes.get(product.taxId ?? ""), presentation ?? null);
    if (lines && hasStock && product.stock !== null && takenBy(lines, product.id) > product.stock) notify("stock_short_added");
    return lines !== null;
  }, [addProduct, taxes, notify, hasStock]);
  const pickTile = useCallback((product: Product) => void add(product), [add]);
  const newProduct = async (code?: string) => { if (await allow("products")) setDialog({ kind: "product", code }); };
  async function scanned(code: string) {
    const found = await store.findByCode(code);
    if (!found) {
      if (!can("products")) return t("scan_unknown", { code });
      setDialog({ kind: "product", code });
      return null;
    }
    const { product, presentation } = found;
    // A code is already a choice: the one of the product means the product itself.
    return add(product, presentation) ? t("scan_added", { name: presentation ? `${product.name} · ${presentation.name}` : product.name }) : null;
  }

  // What there is of each product of this sale, read again after every sale.
  const wanted = [...new Set(active?.lines.flatMap((line) => line.productId ?? []))].sort().join(" ");
  const [levels, setLevels] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    let current = true;
    store.stock.levels(wanted && hasStock ? wanted.split(" ") : []).then((found) => { if (current) setLevels(found); }, console.error);
    return () => { current = false; };
  }, [store, wanted, list, hasStock]);

  /** Enter adds the product with that exact code, or the only one found. */
  async function onEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    const typed = event.currentTarget.value.trim();
    if (!typed) return;
    await run(async () => {
      const found = await store.findToSell(typed);
      if (!found) {
        if (looksLikeBarcode(typed)) void newProduct(typed);
        return;
      }
      const byCode = found.presentation !== null || found.product.code === typed;
      if (add(found.product, byCode ? found.presentation : undefined)) search("");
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

  const { total: gross } = saleAmounts(active.lines, business.pricesIncludeTax);
  const off = discountAmount(active.discount, gross);
  const total = gross - off;
  const money = (amount: number) => formatMoney(amount, business.baseCurrency, business.numberFormat, business.secondCurrency);
  const second = dueInSecond(total, business);
  const units = active.lines.reduce((sum, line) => sum + (sellsParts(line.unit) && !line.presentationId ? 1 : line.quantity / QUANTITY_SCALE), 0);

  return (
    <div className="sell">
      <section className="sell-work">
        <h1 className="hidden-text" tabIndex={-1}>{t("nav_sell")}</h1>
        <ForgottenShift link />
        <div className="tabs">
          {sales.map((sale) => (
            <button key={sale.id} type="button" className="button" aria-pressed={sale.id === active.id} onClick={() => pick(sale.id)}>
              {t("sale_tab", { slot: sale.slot })}{sale.customer && <span className="tab-name">{sale.customer.name}</span>}
            </button>
          ))}
          <button type="button" className="button icon-only" aria-label={t("sale_open_another")} onClick={start}><Icon name="plus" /></button>
        </div>
        <div className="sell-tools">
          <input className="input" type="search" enterKeyHint="done" placeholder={t("product_search")} aria-label={t("product_search")} value={text} autoComplete="off"
            onChange={(event) => search(event.target.value)} onKeyDown={(event) => void onEnter(event)} />
          <ScanButton onCode={scanned} />
          <button type="button" className="button" onClick={() => setDialog({ kind: "free" })}>{t("free_price")}</button>
          <button type="button" className="button" onClick={() => void newProduct()}>{t("product_new")}</button>
        </div>
        <CategoryBar categories={catalog.categories} value={categoryId} onPick={pickCategory} />
        <div className="tiles-box" ref={scroller}>
          <div className="tiles">
            {list.items.map((product) => (
              <Tile key={product.id} product={product} color={colors.get(product.categoryId ?? "")} onAdd={pickTile} business={business} />
            ))}
          </div>
          {!list.items.length && (list.any
            ? (
              <div className="empty"><p>{t("products_not_found")}</p>
                {text.trim() && <button type="button" className="button" onClick={() => void newProduct()}>{t("product_create_named", { name: text.trim() })}</button>}</div>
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
            {(active.lines.length > 0 || sales.length > 1 || active.customer || active.note) && <button type="button" className="button" onClick={() => void discard()}>{t("sale_discard")}</button>}
            <button type="button" className="button icon-only ticket-close" aria-label={t("close")} onClick={() => setTicketOpen(false)}><Icon name="close" /></button>
          </div>
        </div>
        {(uses("customers") || active.customer || active.note) && <button type="button" className="button sale-info" onClick={() => setDialog({ kind: "info" })}>
          <Icon name="user" /><span>{active.customer || active.note ? <>{active.customer && <b>{active.customer.name}</b>}{active.note && <small>{active.note}</small>}</> : t("sale_info")}</span>
        </button>}
        <Lines lines={active.lines} levels={levels} saleId={active.id} business={business} t={t} onQuantity={setQuantity} onType={(line) => setDialog({ kind: "quantity", line })} />
        {off > 0 && (
          <div className="row ticket-discount">
            <span>{t("discount")}{active.discount!.kind === "percent" && ` (${formatScaled(active.discount!.value, TAX_DECIMALS, business.numberFormat, { minDecimals: 0 })}%)`}</span>
            <b>−{money(off)}</b>
            <button type="button" className="button icon-only" aria-label={t("discount_remove")} onClick={() => void run(() => setDiscount(active.id, null))}><Icon name="close" /></button>
          </div>
        )}
        <div className="ticket-total" aria-live="polite">
          <span>{t("total")}</span>
          <b>{money(total)}</b>
          {second !== null && <span className="muted">{formatMoney(second, business.secondCurrency!, business.numberFormat, business.baseCurrency)}</span>}
          {gross > 0 && off === 0 && (
            <button type="button" className="button" onClick={() => void allow("discount").then((yes) => { if (yes) setDialog({ kind: "discount" }); })}>{t("discount")}</button>
          )}
        </div>
        <button type="button" className="button primary large" aria-disabled={!active.lines.length}
          onClick={() => (active.lines.length ? setDialog({ kind: shift ? "pay" : "shift" }) : notify("sale_empty_warning"))}>{t("charge")}</button>
      </aside>

      {dialog?.kind === "free" && (
        <FreePriceDialog taxes={catalog.taxes} onClose={() => setDialog(null)}
          onAdd={(name, price, tax) => { if (addFree(name, price, tax)) setDialog(null); }} />
      )}
      {dialog?.kind === "product" && (
        <QuickProductDialog name={list.items.length || dialog.code ? "" : text.trim()} code={dialog.code} categoryId={categoryId} onClose={() => setDialog(null)}
          onSaved={(product) => { add(product); setDialog(null); if (text) search(""); else void load(); }} />
      )}
      {dialog?.kind === "choose" && (
        <PresentationChoice product={dialog.product} onClose={() => setDialog(null)} onPick={(presentation) => { if (add(dialog.product, presentation)) setDialog(null); }} />
      )}
      {dialog?.kind === "quantity" && (
        <QuantityDialog line={dialog.line} onClose={() => setDialog(null)}
          onSave={(quantity) => { if (setQuantity(dialog.line.id, quantity)) setDialog(null); }} />
      )}
      {dialog?.kind === "discount" && (
        <DiscountDialog gross={gross} onClose={() => setDialog(null)} onSave={async (discount) => { await setDiscount(active.id, discount); setDialog(null); }} />
      )}
      {dialog?.kind === "info" && <SaleInfoDialog sale={active} onClose={() => setDialog(null)} onSave={async (customer, note) => { await setInfo(active.id, customer, note); setDialog(null); }} />}
      {dialog?.kind === "shift" && <OpenShiftDialog intro={t("shift_open_first")} onClose={() => setDialog(null)} onOpened={() => setDialog({ kind: "pay" })} />}
      {dialog?.kind === "pay" && (
        <Pay sale={active} total={total} onClose={() => setDialog(null)} onChanged={() => { setDialog(null); void loadSales(); void load(); }}
          onNext={(id) => { drop(id); start(); setDialog(null); setTicketOpen(false); if (text) search(""); else void load(); }} />
      )}
    </div>
  );
}

/** Drawn again only when its own product changes, so long lists stay fast. */
const Tile = memo(function Tile({ product, color, onAdd, business }: {
  product: Product; color: CategoryColor | undefined; onAdd(product: Product): void; business: Business;
}) {
  const stockText = useStockText();
  const { uses } = useApp();
  return (
    <button type="button" className="tile" onClick={() => onAdd(product)}>
      <ProductPhoto size="tile" product={product} color={color} name={product.name} />
      <span className="tile-text">
        <span>{product.name}</span>
        {uses("stock") && product.stock !== null && <small className={product.stock > 0 ? "tile-stock" : "tile-stock loss"}>{stockText(product.stock, product.unit)}</small>}
        <b>{formatMoney(product.price, business.baseCurrency, business.numberFormat, business.secondCurrency)}</b>
      </span>
    </button>
  );
});

function Lines({ lines, levels, saleId, business, t, onQuantity, onType }: {
  lines: OpenLine[]; levels: Map<string, number>; saleId: string; business: Business; t: Translate;
  onQuantity(id: string, quantity: number): void; onType(line: OpenLine): void;
}) {
  const quantity = useQuantity();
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
      {lines.map((line) => ({ line, name: lineName(line), left: levels.get(line.productId ?? "") })).map(({ line, name, left }) => (
        <div className="ticket-line" key={line.id}>
          <span className="ticket-name">{name}</span>
          <b>{money(lineAmounts(line, business.pricesIncludeTax).total)}</b>
          <span className="muted">{money(line.price)}{line.taxRate > 0 && !business.pricesIncludeTax && ` + ${line.taxName}`}
            {left !== undefined && takenBy(lines, line.productId!) > left && <><br /><span className="loss">{t("stock_short_line", { amount: quantity.show(left, line.unit) })}</span></>}</span>
          <span className="quantity">
            <button type="button" aria-label={t(line.quantity > QUANTITY_SCALE ? "quantity_less" : "quantity_remove", { name })} onClick={() => onQuantity(line.id, line.quantity - QUANTITY_SCALE)}><Icon name="minus" /></button>
            <button type="button" className="quantity-number" aria-label={t("quantity_change", { name, units: line.quantity / QUANTITY_SCALE })} onClick={() => onType(line)}>
              {formatScaled(line.quantity, 3, business.numberFormat, { minDecimals: 0 })}
            </button>
            <button type="button" aria-label={t("quantity_more", { name })} onClick={() => onQuantity(line.id, line.quantity + QUANTITY_SCALE)}><Icon name="plus" /></button>
          </span>
        </div>
      ))}
    </div>
  );
}
