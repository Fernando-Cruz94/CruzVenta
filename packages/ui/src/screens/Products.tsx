import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { freeStock, formatMoney, unitProfit, type Business, type Category, type Product, type Tax } from "@cruzventa/core";
import { Icon } from "../components.tsx";
import { useApp } from "../context.tsx";
import type { Translate } from "../i18n/index.ts";
import { useProductList } from "../productList.ts";
import { CategoriesDialog } from "./Categories.tsx";
import { CategoryBar } from "./CategoryBar.tsx";
import { ProductForm, type FormNext } from "./ProductForm.tsx";
import { ProductPhoto } from "./ProductPhoto.tsx";
import { ScanButton } from "./Scanner.tsx";
import { useStockText } from "./StockDialogs.tsx";
import { GroupDialog } from "./VariantDialogs.tsx";

export function Products() {
  const { store, business, t, notify, confirmLeave, can, allow, go, uses } = useApp();
  const showsCost = can("costs");
  const { text, categoryId, list, failed, load, scroller, end, search, pickCategory } = useProductList({ grouped: true });
  const [categories, setCategories] = useState<Category[]>([]);
  const [taxes, setTaxes] = useState<Tax[]>([]);
  const [open, setOpen] = useState<{ product: Product | null; code?: string; next?: FormNext; key: string } | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);

  const loadCategories = useCallback(
    () => store.listCategories().then(setCategories, () => notify("error_load", true)), [store, notify]);
  useEffect(() => {
    void loadCategories();
    store.listTaxes().then(setTaxes, () => notify("error_load", true));
  }, [store, loadCategories, notify]);

  const openId = useRef<string | undefined>(undefined);
  openId.current = open?.product?.id;
  const show = useCallback(async (product: Product | null, code?: string) => {
    if (product?.group) return setGroup(product.group.id);
    if (product && openId.current === product.id) return;
    if ((await confirmLeave()) && (await allow("products"))) setOpen({ product, code, key: crypto.randomUUID() });
  }, [confirmLeave, allow]);
  /** Opens what has that code, or starts a new product with it. */
  async function scanned(code: string) {
    const found = await store.findByCode(code);
    void show(found?.product ?? null, found ? undefined : code);
    return null;
  }
  async function afterCategories() {
    const fresh = await store.listCategories();
    setCategories(fresh);
    if (categoryId && !fresh.some((c) => c.id === categoryId)) pickCategory(null);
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
        <div className="search-row">
          <input className="input" type="search" placeholder={t("product_search")} aria-label={t("product_search")} value={text} autoComplete="off"
            onChange={(event) => search(event.target.value)} />
          <ScanButton onCode={scanned} />
        </div>
        <CategoryBar categories={categories} value={categoryId} onPick={pickCategory}>
          <button type="button" className="category manage" onClick={() => void allow("products").then((yes) => { if (yes) setManaging(true); })}>{t("categories_manage")}</button>
        </CategoryBar>
        <div className="scroller" ref={scroller}>
          {failed && (
            <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>
          )}
          {!failed && list?.items.map((product) => (
            <ProductRow key={product.id} product={product} category={categoryById.get(product.categoryId ?? "")}
              taxRate={taxRates.get(product.taxId ?? "") ?? 0} selected={open?.product?.id === product.id || (product.group !== undefined && open?.product?.groupId === product.groupId)} showsCost={showsCost} onOpen={show} business={business} t={t} />
          ))}
          {!failed && list && !list.items.length && (
            list.any
              ? <div className="empty"><p>{t("products_not_found")}</p></div>
              : <div className="empty"><h2>{t("products_empty_title")}</h2><p className="muted">{t("products_empty_body")}</p>{uses("excel") && <button type="button" className="button" onClick={() => go("excel", "import")}>{t("import_from_excel")}</button>}</div>
          )}
          <div ref={end} />
        </div>
      </section>
      <aside className={open ? "editor" : "editor idle"}>
        {open
          ? <ProductForm key={open.key} product={open.product} code={open.code} categoryId={categoryId} categories={categories} taxes={taxes}
              next={open.next} onGroup={setGroup}
              onSaved={(product, next) => { setOpen(next ? { product, next, key: crypto.randomUUID() } : null); void load(); }} onRemoved={() => { setOpen(null); void load(); }}
              onClose={() => setOpen(null)} onCategory={loadCategories} onStock={() => void load()} />
          : <div className="empty muted"><Icon name="products" /><p>{t("product_pick")}</p></div>}
      </aside>
      {group && <GroupDialog groupId={group} onClose={() => setGroup(null)} onOpen={(product) => { setGroup(null); void show(product); }} onChanged={() => void load()} />}
      {managing && <CategoriesDialog categories={categories} onClose={() => setManaging(false)} onChange={afterCategories} />}
    </div>
  );
}

/** Drawn again only when its own product changes, so long lists stay fast. */
const ProductRow = memo(function ProductRow({ product, category, taxRate, selected, showsCost, onOpen, business, t }: {
  product: Product; category: Category | undefined; taxRate: number; selected: boolean; showsCost: boolean;
  onOpen(product: Product): Promise<void>; business: Business; t: Translate;
}) {
  const money = (amount: number) => formatMoney(amount, business.baseCurrency, business.numberFormat, business.secondCurrency);
  const stockText = useStockText();
  const { uses } = useApp();
  const { group } = product;
  const name = group?.name ?? product.name;
  const stock = group ? group.stock : freeStock(product);
  const profit = showsCost && product.cost && !group ? unitProfit(product.price, product.cost, taxRate, business.pricesIncludeTax).amount : null;
  return (
    <button type="button" className="product-row" aria-current={selected || undefined} onClick={() => void onOpen(product)}>
      <ProductPhoto size="small" product={product} color={category?.color} name={name} />
      <span><strong>{name}</strong><small>{[category?.name ?? t("category_none"), group ? t("variants_count", { count: group.count }) : product.code, product.comboCount > 0 && t("combo"), uses("stock") && stock !== null && stockText(stock, product.unit)].filter(Boolean).join(" · ")}</small></span>
      <span className="numbers">
        <b>{group && group.minPrice < group.maxPrice ? t("price_from", { price: money(group.minPrice) }) : money(group?.minPrice ?? product.price)}</b>
        {profit !== null && (
          <small className={profit < 0 ? "loss" : undefined}>{t(profit < 0 ? "product_loss_short" : "product_profit_short", { amount: money(Math.abs(profit)) })}</small>
        )}
      </span>
    </button>
  );
});
