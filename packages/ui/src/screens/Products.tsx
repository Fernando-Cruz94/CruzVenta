import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatMoney, unitProfit, type Business, type Category, type Product, type Tax } from "@cruzventa/core";
import { Icon } from "../components.tsx";
import { useApp } from "../context.tsx";
import type { Translate } from "../i18n/index.ts";
import { CategoriesDialog } from "./Categories.tsx";
import { ProductForm } from "./ProductForm.tsx";
import { ProductPhoto } from "./ProductPhoto.tsx";

const PAGE = 60;

export function Products() {
  const { store, business, t, notify, confirmLeave } = useApp();
  const [text, setText] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [list, setList] = useState<{ items: Product[]; total: number; any: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [taxes, setTaxes] = useState<Tax[]>([]);
  const [open, setOpen] = useState<{ product: Product | null; key: string } | null>(null);
  const [managing, setManaging] = useState(false);
  const request = useRef(0);
  const shown = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);

  /** Reads the list again, keeping as many products as were on screen. */
  const load = useCallback(async () => {
    const mine = ++request.current;
    try {
      const [items, total, any] = await Promise.all([
        store.listProducts({ text, categoryId, limit: Math.max(PAGE, shown.current) }), store.countProducts({ text, categoryId }), store.countProducts(),
      ]);
      // An older, slower search must not replace a newer one.
      if (mine === request.current) { setList({ items, total, any: any > 0 }); setFailed(false); }
    } catch (error) {
      console.error(error);
      if (mine === request.current) setFailed(true);
    }
  }, [store, text, categoryId]);
  useEffect(() => void load(), [load]);
  useEffect(() => { shown.current = list?.items.length ?? 0; }, [list]);

  const loadMore = useCallback(async () => {
    const mine = request.current;
    const offset = shown.current;
    try {
      const next = await store.listProducts({ text, categoryId, limit: PAGE, offset });
      if (mine !== request.current) return;
      setList((old) => (old && old.items.length === offset ? { ...old, items: [...old.items, ...next] } : old));
    } catch (error) {
      console.error(error);
      notify("error_load", true);
    }
  }, [store, text, categoryId, notify]);

  const loadCategories = useCallback(
    () => store.listCategories().then(setCategories, () => notify("error_load", true)), [store, notify]);
  useEffect(() => {
    void loadCategories();
    store.listTaxes().then(setTaxes, () => notify("error_load", true));
  }, [store, loadCategories, notify]);

  const hasMore = list !== null && list.items.length < list.total;
  useEffect(() => {
    if (!hasMore || !end.current) return;
    const observer = new IntersectionObserver(
      (entries) => { if (entries.some((entry) => entry.isIntersecting)) void loadMore(); },
      { root: scroller.current, rootMargin: "400px" });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [hasMore, list, loadMore]);

  function filter(change: () => void) {
    shown.current = 0;
    change();
    scroller.current?.scrollTo(0, 0);
  }
  const openId = useRef<string | undefined>(undefined);
  openId.current = open?.product?.id;
  const show = useCallback(async (product: Product | null) => {
    if (product && openId.current === product.id) return;
    if (await confirmLeave()) setOpen({ product, key: crypto.randomUUID() });
  }, [confirmLeave]);
  async function afterCategories() {
    const fresh = await store.listCategories();
    setCategories(fresh);
    if (categoryId && !fresh.some((c) => c.id === categoryId)) setCategoryId(null);
    else await load();
  }

  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const taxRates = useMemo(() => new Map(taxes.map((tax) => [tax.id, tax.rate])), [taxes]);

  return (
    <div className="products">
      <section className="products-list">
        <div className="row">
          <div>
            <h1 tabIndex={-1}>{t("products")}</h1>
            <span className="muted" aria-live="polite">{list ? (list.total === 1 ? t("product_count_one") : t("product_count", { count: list.total })) : ""}</span>
          </div>
          <button type="button" className="button primary" onClick={() => void show(null)}><Icon name="plus" />{t("product_new")}</button>
        </div>
        <input className="input" type="search" placeholder={t("product_search")} aria-label={t("product_search")} value={text} autoComplete="off"
          onChange={(event) => { const value = event.target.value; filter(() => setText(value)); }} />
        <div className="categories">
          {categories.length > 0 && (
            <button type="button" className="category" data-color="slate" aria-pressed={categoryId === null} onClick={() => filter(() => setCategoryId(null))}>{t("category_all")}</button>
          )}
          {categories.map((category) => (
            <button key={category.id} type="button" className="category" data-color={category.color} aria-pressed={categoryId === category.id}
              onClick={() => filter(() => setCategoryId(category.id))}>{category.name}</button>
          ))}
          <button type="button" className="category manage" onClick={() => setManaging(true)}>{t("categories_manage")}</button>
        </div>
        <div className="scroller" ref={scroller}>
          {failed && (
            <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>
          )}
          {!failed && list?.items.map((product) => (
            <ProductRow key={product.id} product={product} category={categoryById.get(product.categoryId ?? "")}
              taxRate={taxRates.get(product.taxId ?? "") ?? 0} selected={open?.product?.id === product.id} onOpen={show} business={business} t={t} />
          ))}
          {!failed && list && !list.items.length && (
            list.any
              ? <div className="empty"><p>{t("products_not_found")}</p></div>
              : <div className="empty"><h2>{t("products_empty_title")}</h2><p className="muted">{t("products_empty_body")}</p></div>
          )}
          <div ref={end} />
        </div>
      </section>
      <aside className={open ? "editor" : "editor idle"}>
        {open
          ? <ProductForm key={open.key} product={open.product} categoryId={categoryId} categories={categories} taxes={taxes}
              onSaved={() => { setOpen(null); void load(); }} onRemoved={() => { setOpen(null); void load(); }}
              onClose={() => setOpen(null)} onCategory={loadCategories} />
          : <div className="empty muted"><Icon name="products" /><p>{t("product_pick")}</p></div>}
      </aside>
      {managing && <CategoriesDialog categories={categories} onClose={() => setManaging(false)} onChange={afterCategories} />}
    </div>
  );
}

/** Drawn again only when its own product changes, so long lists stay fast. */
const ProductRow = memo(function ProductRow({ product, category, taxRate, selected, onOpen, business, t }: {
  product: Product; category: Category | undefined; taxRate: number; selected: boolean;
  onOpen(product: Product): Promise<void>; business: Business; t: Translate;
}) {
  const money = (amount: number) => formatMoney(amount, business.baseCurrency, business.numberFormat, business.secondCurrency);
  const profit = product.cost ? unitProfit(product.price, product.cost, taxRate, business.pricesIncludeTax).amount : null;
  return (
    <button type="button" className="product-row" aria-current={selected || undefined} onClick={() => void onOpen(product)}>
      <ProductPhoto size="small" product={product} color={category?.color} name={product.name} />
      <span><strong>{product.name}</strong><small>{[category?.name ?? t("category_none"), product.code].filter(Boolean).join(" · ")}</small></span>
      <span className="numbers">
        <b>{money(product.price)}</b>
        {profit !== null && (
          <small className={profit < 0 ? "loss" : undefined}>{t(profit < 0 ? "product_loss_short" : "product_profit_short", { amount: money(Math.abs(profit)) })}</small>
        )}
      </span>
    </button>
  );
});
