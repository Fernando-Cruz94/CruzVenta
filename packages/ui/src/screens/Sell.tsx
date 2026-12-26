import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  discountAmount, dueInSecond, formatMoney, formatScaled, freeStock, looksLikeBarcode, ORDER_KINDS, pointsOff, priceInList, QUANTITY_SCALE, sellsParts, TAX_DECIMALS,
  type Business, type Category, type CategoryColor, type Presentation, type PricedLine, type PricedSale, type Product, type Tax,
} from "@cruzventa/core";
import type { ComboPart, OpenLine } from "@cruzventa/db";
import { Icon } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { staleReason, useSaving } from "../form.ts";
import type { Translate } from "../i18n/index.ts";
import { useProductList } from "../productList.ts";
import { useQuantity } from "../quantity.ts";
import { writeDay } from "../periods.ts";
import { CategoryBar } from "./CategoryBar.tsx";
import { SaleInfoDialog } from "./CustomerDialogs.tsx";
import { DiscountDialog } from "./DiscountDialog.tsx";
import { takenBy, useOpenSales } from "./openSales.ts";
import { OrderDialog, OrderForm } from "./OrderDialogs.tsx";
import { Pay } from "./Pay.tsx";
import { UsePointsDialog } from "./PointsDialogs.tsx";
import { PriceListDialog } from "./PriceListDialogs.tsx";
import { ProductPhoto } from "./ProductPhoto.tsx";
import { OpenShiftDialog } from "./ShiftDialogs.tsx";
import { ForgottenShift } from "./Notices.tsx";
import { ScanButton } from "./Scanner.tsx";
import { FreePriceDialog, lineName, PresentationChoice, QuantityDialog, QuickProductDialog } from "./SellDialogs.tsx";
import { useStockText } from "./StockDialogs.tsx";
import { VariantChoice } from "./VariantDialogs.tsx";

type Dialog = { kind: "free" } | { kind: "product"; code?: string } | { kind: "choose"; product: Product } | { kind: "variant"; groupId: string } | { kind: "quantity"; line: OpenLine } | { kind: "pay" } | { kind: "shift" } | { kind: "discount" } | { kind: "info" } | { kind: "list" } | { kind: "keep" } | { kind: "kept"; id: string } | { kind: "points" };

/** What there is of what is being sold, also inside the combos. */
interface Levels {
  left: Map<string, number>;
  combos: Map<string, ComboPart[]>;
  expired: Map<string, number>;
}
const NO_LEVELS: Levels = { left: new Map(), combos: new Map(), expired: new Map() };

export function Sell() {
  const { store, business, shift, t, notify, ask, can, allow, uses } = useApp();
  const hasStock = uses("stock");
  const hasExpiry = uses("expiry");
  const { text, categoryId, list, failed, load, scroller, end, search, pickCategory } = useProductList({ grouped: true });
  const { sales, active, book, failed: salesFailed, load: loadSales, priceOf, setPriceList, addProduct, addFree, setQuantity, setDiscount, setInfo, setPoints, pick, start, drop } = useOpenSales();
  const priced = useMemo(() => active && priceOf(active, book), [active, book, priceOf]);
  const priceList = book.lists.find((one) => one.id === active?.priceListId);
  const priceAt = (product: Product, presentation: Presentation | null) => {
    const price = presentation?.price ?? product.price;
    return priceList ? priceInList(priceList, { productId: product.id, presentationId: presentation?.id ?? null }, price, book) : price;
  };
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
    if (presentation === undefined && product.group) {
      setDialog({ kind: "variant", groupId: product.group.id });
      return true;
    }
    if (presentation === undefined && product.presentationCount > 0) {
      setDialog({ kind: "choose", product });
      return true;
    }
    const lines = addProduct(product, taxes.get(product.taxId ?? ""), presentation ?? null);
    const left = product.comboCount ? product.comboLeft : freeStock(product);
    if (lines && hasStock && left !== null && (takenBy(lines, NO_LEVELS.combos).get(product.id) ?? 0) > left) notify("stock_short_added");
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
  const [levels, setLevels] = useState<Levels>(NO_LEVELS);
  useEffect(() => {
    let current = true;
    const ids = wanted && hasStock ? wanted.split(" ") : [];
    async function read(): Promise<Levels> {
      if (!ids.length) return NO_LEVELS;
      const known = await store.combos.parts(ids);
      const combos = new Map(await Promise.all([...known.keys()].map(async (id) => [id, await store.combos.items(id)] as const)));
      const all = [...new Set([...ids, ...[...combos.values()].flatMap((parts) => parts.map((part) => part.productId))])];
      const [left, expired] = await Promise.all([store.stock.available(all), hasExpiry ? store.expiry.expired(all, writeDay(new Date())) : new Map<string, number>()]);
      return { left, combos, expired };
    }
    read().then((found) => { if (current) setLevels(found); }, console.error);
    return () => { current = false; };
  }, [store, wanted, list, hasStock, hasExpiry]);

  // Read again after every sale, and when it belongs to somebody else.
  const [balance, setBalance] = useState(0);
  const customerId = active?.customer?.id;
  const hasPoints = business.points !== null;
  useEffect(() => {
    let current = true;
    (hasPoints && customerId ? store.points.balance(customerId) : Promise.resolve(0)).then((found) => { if (current) setBalance(found); }, console.error);
    return () => { current = false; };
  }, [store, hasPoints, customerId, active?.id]);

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
  if (!list || !sales || !active || !priced || !catalog) return <div className="empty muted">{t("loading_short")}</div>;

  const gross = priced.total;
  const off = discountAmount(active.discount, gross);
  const used = pointsOff(active.customer ? active.points : 0, gross - off, business.points);
  const total = gross - off - used.off;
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
              <Tile key={product.id} product={product} price={product.group && priceList ? null : priceAt(product, null)} color={colors.get(product.categoryId ?? "")} onAdd={pickTile} business={business} />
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
            {(active.lines.length > 0 || sales.length > 1 || active.customer || active.note || active.priceListId) && <button type="button" className="button" onClick={() => void discard()}>{t("sale_discard")}</button>}
            <button type="button" className="button icon-only ticket-close" aria-label={t("close")} onClick={() => setTicketOpen(false)}><Icon name="close" /></button>
          </div>
        </div>
        {(uses("customers") || active.customer || active.note) && <button type="button" className="button sale-info" onClick={() => setDialog({ kind: "info" })}>
          <Icon name="user" /><span>{active.customer || active.note ? <>{active.customer && <b>{active.customer.name}</b>}{active.note && <small>{active.note}</small>}</> : t("sale_info")}</span>
        </button>}
        {book.lists.length > 0 && <button type="button" className="button sale-info" onClick={() => void allow("discount").then((yes) => { if (yes) setDialog({ kind: "list" }); })}>
          <span>{t("list_in_use", { name: priceList?.name ?? t("list_usual") })}</span>
        </button>}
        <Lines lines={active.lines} priced={priced.lines} levels={levels} saleId={active.id} business={business} t={t} onQuantity={setQuantity} onType={(line) => setDialog({ kind: "quantity", line })} />
        <Hints hints={priced.hints} t={t} />
        {priced.promotion && <div className="row ticket-discount"><span>{priced.promotion.name}</span><b>−{money(priced.promotion.amount)}</b></div>}
        {off > 0 && (
          <div className="row ticket-discount">
            <span>{t("discount")}{active.discount!.kind === "percent" && ` (${formatScaled(active.discount!.value, TAX_DECIMALS, business.numberFormat, { minDecimals: 0 })}%)`}</span>
            <b>−{money(off)}</b>
            <button type="button" className="button icon-only" aria-label={t("discount_remove")} onClick={() => void run(() => setDiscount(active.id, null))}><Icon name="close" /></button>
          </div>
        )}
        {used.points > 0 ? (
          <div className="row ticket-discount">
            <span>{t("points_used", { points: used.points })}</span>
            <b>−{money(used.off)}</b>
            <button type="button" className="button icon-only" aria-label={t("points_unuse")} onClick={() => void run(() => setPoints(active.id, 0))}><Icon name="close" /></button>
          </div>
        ) : balance > 0 && active.lines.length > 0 && pointsOff(balance, gross - off, business.points).points > 0 && (
          <button type="button" className="button sale-info" onClick={() => setDialog({ kind: "points" })}><span>{t("points_offer", { points: balance, amount: money(balance * business.points!.value) })}</span></button>
        )}
        <div className="ticket-total" aria-live="polite">
          <span>{t("total")}</span>
          <b>{money(total)}</b>
          {second !== null && <span className="muted">{formatMoney(second, business.secondCurrency!, business.numberFormat, business.baseCurrency)}</span>}
          {gross > 0 && off === 0 && (
            <button type="button" className="button" onClick={() => void allow("discount").then((yes) => { if (yes) setDialog({ kind: "discount" }); })}>{t("discount")}</button>
          )}
        </div>
        <div className="ticket-end">
          {uses("orders") && active.lines.length > 0 && <button type="button" className="button keep" onClick={() => setDialog({ kind: "keep" })}>{t("order_keep")}</button>}
          <button type="button" className="button primary large" aria-disabled={!active.lines.length}
            onClick={() => (active.lines.length ? setDialog({ kind: shift ? "pay" : "shift" }) : notify("sale_empty_warning"))}>{t("charge")}</button>
        </div>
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
        <PresentationChoice product={dialog.product} priceAt={priceAt} onClose={() => setDialog(null)} onPick={(presentation) => { if (add(dialog.product, presentation)) setDialog(null); }} />
      )}
      {dialog?.kind === "variant" && (
        <VariantChoice groupId={dialog.groupId} priceAt={(product) => priceAt(product, null)} onClose={() => setDialog(null)} onPick={(product) => { setDialog(null); add(product); }} />
      )}
      {dialog?.kind === "quantity" && (
        <QuantityDialog line={dialog.line} onClose={() => setDialog(null)}
          onSave={(quantity) => { if (setQuantity(dialog.line.id, quantity)) setDialog(null); }} />
      )}
      {dialog?.kind === "discount" && (
        <DiscountDialog gross={gross} onClose={() => setDialog(null)} onSave={async (discount) => { await setDiscount(active.id, discount); setDialog(null); }} />
      )}
      {dialog?.kind === "info" && <SaleInfoDialog sale={active} onClose={() => setDialog(null)} onSave={async (customer, note) => { await setInfo(active.id, customer, note); setDialog(null); }} />}
      {dialog?.kind === "list" && <PriceListDialog lists={book.lists} value={active.priceListId} onClose={() => setDialog(null)} onPick={async (id) => { await setPriceList(active.id, id); setDialog(null); }} />}
      {dialog?.kind === "points" && <UsePointsDialog balance={balance} total={gross - off} onClose={() => setDialog(null)} onSave={async (points) => { await setPoints(active.id, points); setDialog(null); }} />}
      {dialog?.kind === "keep" && (
        <OrderForm title={t("order_keep")} kinds={ORDER_KINDS} start={{ kind: "quote", customer: active.customer, day: null, place: "", note: active.note }} total={gross - off} notice={used.points > 0 ? t("order_no_points") : undefined}
          onClose={() => setDialog(null)} onSave={async (input) => {
            try {
              await store.sales.saveOpen(active);
              const order = await store.orders.create(active.id, input, gross - off);
              drop(active.id);
              setTicketOpen(false);
              setDialog({ kind: "kept", id: order.id });
              notify("order_saved");
              void load();
            } catch (error) {
              const stale = staleReason(error);
              if (!stale) throw error;
              notify(stale, true);
              setDialog(null);
              void loadSales();
            }
          }} />
      )}
      {dialog?.kind === "kept" && <OrderDialog id={dialog.id} onClose={() => { setDialog(null); void load(); }} onChanged={() => void load()} />}
      {dialog?.kind === "shift" && <OpenShiftDialog intro={t("shift_open_first")} onClose={() => setDialog(null)} onOpened={() => setDialog({ kind: "pay" })} />}
      {dialog?.kind === "pay" && (
        <Pay total={total} onCharge={async (payment) => {
          // Saved again so that what is charged is exactly what is on screen.
          await store.sales.saveOpen(active);
          try {
            return await store.sales.complete(active.id, payment, total);
          } catch (error) {
            if (staleReason(error) === "points_changed") await store.sales.setPoints(active.id, 0);
            throw error;
          }
        }} onClose={() => setDialog(null)} onChanged={() => { setDialog(null); void loadSales(); void load(); }}
          onNext={(id) => { drop(id); start(); setDialog(null); setTicketOpen(false); if (text) search(""); else void load(); }} />
      )}
    </div>
  );
}

/** Drawn again only when its own product changes, so long lists stay fast. */
const Tile = memo(function Tile({ product, price, color, onAdd, business }: {
  product: Product; price: number | null; color: CategoryColor | undefined; onAdd(product: Product): void; business: Business;
}) {
  const stockText = useStockText();
  const { uses, t } = useApp();
  const { group } = product;
  const name = group?.name ?? product.name;
  const money = (amount: number) => formatMoney(amount, business.baseCurrency, business.numberFormat, business.secondCurrency);
  // A combo has no stock, but it can run out of something it is made of.
  const [stock, unit] = [group ? group.stock : product.comboCount ? product.comboLeft : freeStock(product), product.unit];
  return (
    <button type="button" className="tile" onClick={() => onAdd(product)}>
      <ProductPhoto size="tile" product={product} color={color} name={name} />
      <span className="tile-text">
        <span>{name}</span>
        {group && <small className="tile-stock">{t("variants_count", { count: group.count })}</small>}
        {uses("stock") && stock !== null && <small className={stock > 0 ? "tile-stock" : "tile-stock loss"}>{stockText(stock, unit)}</small>}
        <b>{price === null ? t("variants_prices") : group && group.minPrice < group.maxPrice ? t("price_from", { price: money(group.minPrice) }) : money(price)}</b>
      </span>
    </button>
  );
});

function Hints({ hints, t }: { hints: PricedSale["hints"]; t: Translate }) {
  return hints.slice(0, 2).map(({ id, name, missing, what }) => (
    <p key={id} className="ticket-hint" aria-live="polite">{what ? t("promo_hint_add", { missing, what, name }) : t(missing === 1 ? "promo_hint_one" : "promo_hint", { missing, name })}</p>
  ));
}

function Lines({ lines, priced, levels, saleId, business, t, onQuantity, onType }: {
  lines: OpenLine[]; priced: PricedLine[]; levels: Levels; saleId: string; business: Business; t: Translate;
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

  const taken = takenBy(lines, levels.combos);
  /** What there is not enough of, or already expired, said where it can be seen before charging. */
  function warnings({ productId, unit }: OpenLine): string[] {
    const parts = levels.combos.get(productId ?? "") ?? [{ productId: productId ?? "", name: "", unit }];
    return parts.flatMap((part) => {
      const [left, expired] = [levels.left.get(part.productId), levels.expired.get(part.productId)];
      const what = part.name && `${part.name}: `;
      return [
        ...(left !== undefined && (taken.get(part.productId) ?? 0) > left ? [what + t("stock_short_line", { amount: quantity.show(left, part.unit) })] : []),
        ...(expired ? [what + t("expiry_line", { amount: quantity.show(expired, part.unit) })] : []),
      ];
    });
  }
  return (
    <div className="ticket-lines" ref={box}>
      {!lines.length && <p className="empty muted">{t("sale_empty")}</p>}
      {lines.map((line, n) => ({ line, price: priced[n]!, name: lineName(line) })).map(({ line, price, name }) => (
        <div className="ticket-line" key={line.id}>
          <span className="ticket-name">{name}</span>
          <b>{money(price.total - (price.promotion?.amount ?? 0))}</b>
          <span className="muted">{price.regularPrice !== null && <><s>{money(price.regularPrice)}</s> </>}{money(price.price)}{line.taxRate > 0 && !business.pricesIncludeTax && ` + ${line.taxName}`}
            {price.promotion && <><br /><span className="promo">{price.promotion.name} −{money(price.promotion.amount)}</span></>}
            {warnings(line).map((text) => <span key={text}><br /><span className="loss">{text}</span></span>)}</span>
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
