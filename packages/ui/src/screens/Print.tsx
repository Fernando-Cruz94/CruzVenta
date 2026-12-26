import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  freeStock, formatScaled, LABEL_SIZES, labelsPerSheet, PAPERS, priceInList, QUANTITY_SCALE, sellsParts,
  type Category, type LabelSize, type Paper, type Presentation, type PriceBook, type Product, type Tax,
} from "@cruzventa/core";
import { fileText } from "../backup.ts";
import { Icon, Segments, SelectField, TextField } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { useSaving } from "../form.ts";
import type { MessageKey } from "../i18n/index.ts";
import type { SharedFile } from "../platform.ts";
import { catalogPdf, catalogPreview, fitsLabel, labelsPdf, labelsPreview, pdfFile, sheetsOf, type CatalogItem, type Label } from "../print.ts";
import { useQuantity } from "../quantity.ts";
import { loadLogo } from "../ticket.ts";
import { HomeTitle } from "./BillParts.tsx";
import { PresentationChoice } from "./SellDialogs.tsx";
import { useMoney } from "./ShiftDialogs.tsx";
import { ProductPicker } from "./StockDialogs.tsx";

const TABS = ["labels", "catalog"] as const;
const MAX_LABELS = 500;
const MAX_CATALOG = 400;

interface Shared { categories: Category[]; taxes: Tax[]; book: PriceBook }

/** Labels with bar codes and a catalog to send, both as PDF. */
export function Print() {
  const { store, go, t, view, notify } = useApp();
  useBack(true, () => go("home"));
  const [tab, setTab] = useState<(typeof TABS)[number]>("labels");
  const [shared, setShared] = useState<Shared | null>(null);
  useEffect(() => {
    Promise.all([store.listCategories(), store.listTaxes(), store.prices.book()]).then(([categories, taxes, book]) => setShared({ categories, taxes, book }),
      (error: unknown) => { console.error(error); notify("error_load", true); });
  }, [store, notify]);
  const first = useMemo(() => (view?.startsWith("labels:") ? view.slice(7).split(",") : []), [view]);
  return (
    <div className="page">
      <div className="stack narrow">
        <HomeTitle title={t("print")} onBack={() => go("home")} />
        <Segments label={t("print_what")} value={tab} onPick={(next) => setTab(next)} options={TABS.map((value) => ({ value, label: t(value) }))} />
        {/* Both stay, so changing the tab loses nothing. */}
        {shared && <div hidden={tab !== "labels"}><Labels {...shared} first={first} /></div>}
        {shared && <div hidden={tab !== "catalog"}><Catalog {...shared} shown={tab === "catalog"} /></div>}
      </div>
    </div>
  );
}

/** Share or save, the same as a ticket. */
function useSend() {
  const { platform: { files }, t, notify } = useApp();
  const [working, setWorking] = useState(false);
  async function send(make: () => Promise<SharedFile>, action: (file: SharedFile) => Promise<unknown>, good?: MessageKey) {
    if (working) return;
    setWorking(true);
    try {
      const done = await action(await make());
      if (good && done !== false) notify(good);
    } catch (error) {
      console.error(error);
      notify("print_failed", true);
    } finally {
      setWorking(false);
    }
  }
  return {
    working,
    buttons: (make: () => Promise<SharedFile>, disabled = false) => (
      <div className="cash-actions">
        {files.share && <button type="button" className="button primary" aria-disabled={working || disabled} onClick={() => { if (!disabled) void send(make, files.share!); }}>{t("ticket_share_pdf")}</button>}
        <button type="button" className={files.share ? "button" : "button primary"} aria-disabled={working || disabled} onClick={() => { if (!disabled) void send(make, files.save, "print_saved"); }}>{t(working ? "print_working" : "ticket_save_pdf")}</button>
      </div>
    ),
  };
}

function useShownPrice({ taxes, book }: Pick<Shared, "taxes" | "book">, listId: string) {
  const { business, t } = useApp();
  const money = useMoney();
  const list = book.lists.find((one) => one.id === listId);
  const amount = (product: Product, presentation: Presentation | null) => {
    const price = presentation?.price ?? product.price;
    return list ? priceInList(list, { productId: product.id, presentationId: presentation?.id ?? null }, price, book) : price;
  };
  /** By the pound it says so, and when the tax is added when charging, that too. */
  const show = (value: number, product: Product, presentation: Presentation | null) => {
    const tax = business.pricesIncludeTax ? undefined : taxes.find((one) => one.id === product.taxId && one.rate > 0);
    const per = sellsParts(product.unit) && !presentation ? ` / ${t(`unit_${product.unit}`).toLocaleLowerCase()}` : "";
    return `${money.show(value, business.baseCurrency)}${per}${tax ? ` + ${tax.name}` : ""}`;
  };
  return { amount, show };
}
const ListField = ({ book, value, onText }: { book: PriceBook; value: string; onText(id: string): void }) => {
  const { t } = useApp();
  return book.lists.length > 0 && <SelectField label={t("print_list")} value={value} onText={onText} options={[{ value: "", label: t("list_usual") }, ...book.lists.map((one) => ({ value: one.id, label: one.name }))]} />;
};

interface Chosen { product: Product; presentation: Presentation | null; copies: string }
const keyOf = ({ product, presentation }: Pick<Chosen, "product" | "presentation">) => `${product.id} ${presentation?.id ?? ""}`;

function Labels({ categories, taxes, book, first }: Shared & { first: string[] }) {
  const { store, business, t, notify, allow, ask } = useApp();
  const { saving, run } = useSaving();
  const { buttons } = useSend();
  const [items, setItems] = useState<Chosen[]>([]);
  const [options, setOptions] = useState({ paper: "letter" as Paper, size: "medium" as LabelSize, start: "1", lines: true, price: true, listId: "" });
  const change = (values: Partial<typeof options>) => setOptions((old) => ({ ...old, ...values }));
  const [picking, setPicking] = useState<{ product: Product | null } | null>(null);
  const { amount, show } = useShownPrice({ taxes, book }, options.listId);

  const add = useCallback((fresh: Array<Pick<Chosen, "product" | "presentation">>) => setItems((old) => [...old, ...fresh.filter((one) => !old.some((other) => keyOf(other) === keyOf(one))).map((one) => ({ ...one, copies: "1" }))]), []);
  useEffect(() => {
    if (!first.length) return;
    Promise.all(first.map((id) => store.getProduct(id))).then((found) => add(found.flatMap((product) => (product ? [{ product, presentation: null }] : []))), (error: unknown) => { console.error(error); notify("error_load", true); });
  }, [store, first, add, notify]);
  const addCategory = (id: string) => run(async () => {
    const found = await store.listProducts({ categoryId: id, limit: MAX_LABELS + 1 });
    if (found.length > MAX_LABELS) return notify("labels_too_many", true);
    add(found.map((product) => ({ product, presentation: null })));
  });

  const per = labelsPerSheet(options.size);
  const start = /^\d{1,2}$/.test(options.start) && Number(options.start) >= 1 && Number(options.start) <= per ? Number(options.start) - 1 : null;
  const copiesOf = (text: string) => (/^\d{1,3}$/.test(text.trim()) ? Number(text) : null);
  const counts = items.map((item) => copiesOf(item.copies));
  const count = counts.reduce<number>((sum, one) => sum + (one ?? 0), 0);
  const codeOf = ({ product, presentation }: Chosen) => (presentation ? presentation.code : product.code);
  const without = items.filter((item) => !codeOf(item));
  const layout = { paper: options.paper, size: options.size, start: start ?? 0, lines: options.lines };
  const unread = items.filter((item) => { const code = codeOf(item); return code && !fitsLabel(code, layout); });
  const isReady = count > 0 && count <= MAX_LABELS && start !== null && !counts.includes(null);
  const labels = useMemo((): Label[] => (isReady ? items.flatMap((item, n) => Array.from({ length: counts[n]! }, () => ({
    name: item.presentation ? `${item.product.name} · ${item.presentation.name}` : item.product.name, code: codeOf(item),
    price: options.price ? show(amount(item.product, item.presentation), item.product, item.presentation) : "",
  }))) : []), [items, options, isReady]);
  const [picture, setPicture] = useState("");
  useEffect(() => {
    if (!labels.length) return setPicture("");
    // Writing a number does not draw the sheet for each digit.
    const wait = setTimeout(() => {
      try { setPicture(labelsPreview(labels, layout)); } catch (error) { console.error(error); notify("print_failed", true); }
    }, 200);
    return () => clearTimeout(wait);
  }, [labels]);

  async function giveCodes() {
    if (!(await allow("products"))) return;
    if (!(await ask({ title: t("codes_title"), body: t("codes_body"), yes: t("codes_make") }))) return;
    await run(async () => {
      await store.giveCodes(without.map(({ product, presentation }) => ({ productId: product.id, presentationId: presentation?.id ?? null })));
      const fresh = await Promise.all(items.map(async (item) => {
        const [product, presentations] = await Promise.all([store.getProduct(item.product.id), item.presentation ? store.presentations(item.product.id) : []]);
        return { ...item, product: product ?? item.product, presentation: presentations.find((one) => one.id === item.presentation?.id) ?? item.presentation };
      }));
      setItems(fresh);
      notify("saved");
    });
  }
  const pick = (product: Product) => { if (product.presentationCount) setPicking({ product }); else { add([{ product, presentation: null }]); setPicking(null); } };
  const setCopies = (item: Chosen, copies: string) => setItems(items.map((one) => (one === item ? { ...one, copies } : one)));
  const name = fileText(t("labels_file", { business: business.name }));

  return (
    <div className="stack">
      <section className="panel stack">
        <p className="muted">{t("labels_hint")}</p>
        {items.map((item, n) => {
          const title = item.presentation ? `${item.product.name} · ${item.presentation.name}` : item.product.name;
          return (
            <div className="label-row" key={keyOf(item)}>
              <span><strong>{title}</strong><br /><small className={codeOf(item) ? "muted" : "loss"}>{codeOf(item) ?? t("labels_no_code")}</small></span>
              <span className="quantity">
                <button type="button" aria-label={t("quantity_less", { name: title })} onClick={() => setCopies(item, String(Math.max(0, (counts[n] ?? 1) - 1)))}><Icon name="minus" /></button>
                <input inputMode="numeric" aria-label={t("labels_copies", { name: title })} aria-invalid={counts[n] === null} value={item.copies} onChange={(event) => setCopies(item, event.target.value)} />
                <button type="button" aria-label={t("quantity_more", { name: title })} onClick={() => setCopies(item, String(Math.min(999, (counts[n] ?? 0) + 1)))}><Icon name="plus" /></button>
              </span>
              <button type="button" className="button icon-only" aria-label={`${t("remove")}: ${title}`} onClick={() => setItems(items.filter((one) => one !== item))}><Icon name="close" /></button>
            </div>
          );
        })}
        <button type="button" className={items.length ? "button" : "button primary large"} onClick={() => setPicking({ product: null })}><Icon name="plus" />{t("promo_add_product")}</button>
        {categories.length > 0 && <SelectField label={t("labels_category")} value="" onText={(id) => { if (id) void addCategory(id); }} options={[{ value: "", label: "—" }, ...categories.map((one) => ({ value: one.id, label: one.name }))]} />}
        {without.length > 0 && (
          <div className="notice"><span>{t(without.length === 1 ? "codes_missing_one" : "codes_missing", { count: without.length })}</span><button type="button" className="button" aria-disabled={saving} onClick={() => void giveCodes()}>{t("codes_make")}</button></div>
        )}
        {unread.length > 0 && <p className="field-error" role="status">{t("labels_unread", { names: unread.slice(0, 3).map((one) => one.product.name).join(", ") })}</p>}
      </section>
      {items.length > 0 && (
        <section className="panel stack">
          <Segments label={t("labels_size")} value={options.size} onPick={(size) => change({ size, start: "1" })} options={(Object.keys(LABEL_SIZES) as LabelSize[]).map((value) => ({ value, label: t(`labels_size_${value}`, { count: labelsPerSheet(value) }) }))} />
          <Segments label={t("labels_paper")} value={options.paper} onPick={(paper) => change({ paper })} options={(Object.keys(PAPERS) as Paper[]).map((value) => ({ value, label: t(`paper_${value}`) }))} />
          <div className="pair">
            <TextField label={t("labels_start")} note={t("labels_start_hint")} inputMode="numeric" value={options.start} onText={(text) => change({ start: text.trim() })} error={start === null && t("labels_start_bad", { max: per })} />
            <ListField book={book} value={options.listId} onText={(listId) => change({ listId })} />
          </div>
          <div>
            <label className="check"><input type="checkbox" checked={options.price} onChange={(event) => change({ price: event.target.checked })} /><span>{t("labels_price")}</span></label>
            <label className="check"><input type="checkbox" checked={options.lines} onChange={(event) => change({ lines: event.target.checked })} /><span>{t("labels_lines")}</span></label>
          </div>
          {count > MAX_LABELS && <p className="field-error">{t("labels_too_many")}</p>}
          {picture && (
            <>
              <p className="muted" aria-live="polite">{t("labels_result", { count, sheets: sheetsOf(count, layout) })}</p>
              <div className="sheet"><img src={picture} alt={t("print_first")} /></div>
            </>
          )}
          {buttons(async () => pdfFile(name, await labelsPdf(labels, layout)), !isReady)}
          <p className="field-note">{t("labels_print_hint")}</p>
        </section>
      )}
      {picking && !picking.product && <ProductPicker title={t("promo_add_product")} onClose={() => setPicking(null)} onPick={pick} onUnknown={() => notify("products_not_found")} />}
      {picking?.product && <PresentationChoice product={picking.product} onClose={() => setPicking(null)} onPick={(presentation) => { add([{ product: picking.product!, presentation }]); setPicking(null); }} />}
    </div>
  );
}

function Catalog({ categories, taxes, book, shown }: Shared & { shown: boolean }) {
  const { store, business, logo, t, notify, uses } = useApp();
  const { working, buttons } = useSend();
  const quantity = useQuantity();
  const [options, setOptions] = useState({ off: [] as string[], prices: true, inStock: true, listId: "" });
  const change = (values: Partial<typeof options>) => setOptions((old) => ({ ...old, ...values }));
  const { amount, show } = useShownPrice({ taxes, book }, options.listId);
  const [progress, setProgress] = useState(0);
  const [data, setData] = useState<{ items: CatalogItem[]; url: string; pages: number; logo: HTMLImageElement | null; load: unknown } | "many" | "empty" | null>(null);
  const request = useRef(0);
  const hasStock = uses("stock");
  const headOf = (image: HTMLImageElement | null) => ({ logo: image, name: business.name, lines: [business.phone, business.address].filter(Boolean), page: (page: number, pages: number) => t("catalog_page", { page, pages }) });

  const load = useCallback(async () => {
    const mine = ++request.current;
    // Those without a category go last, with a title only when there are others.
    const groups = [...categories.map((one) => ({ id: one.id as string | null, name: one.name })), { id: null, name: "" }].filter((one) => !options.off.includes(one.id ?? ""));
    const isThere = (stock: number | null) => !hasStock || !options.inStock || stock === null || stock > 0;
    const items: CatalogItem[] = [];
    try {
      const all = await store.listProducts({ limit: 10_000, grouped: true });
      for (const { id, name } of groups) {
        const title = name || (items.length ? t("category_none") : "");
        for (const product of all.filter((one) => one.categoryId === id)) {
          // Of sizes and colors, one with stock is enough, whatever the others add up to.
          const variants = product.group ? (await store.variants.list(product.group.id)).filter((one) => isThere(freeStock(one))) : [];
          if (product.group ? !variants.length : !isThere(product.comboCount ? product.comboLeft : freeStock(product))) continue;
          if (items.length === MAX_CATALOG) { if (mine === request.current) setData("many"); return; }
          const [parts, boxes, photo] = await Promise.all([
            product.comboCount ? store.combos.items(product.id) : [],
            product.presentationCount && !product.group ? store.presentations(product.id) : [], product.photoVersion ? store.getPhoto(product.id) : null,
          ]);
          const prices = (variants.length ? variants : [product]).map((one) => amount(one, null));
          const [least, most] = [Math.min(...prices), Math.max(...prices)];
          const price = show(least, product, null);
          items.push({
            category: title, name: product.group?.name ?? product.name, photo,
            detail: variants.length ? variants.map((one) => one.variant).join(", ")
              : parts.length ? parts.map((part) => `${quantity.show(part.quantity, part.unit)} × ${part.name}`).join(" + ")
                : boxes.map((box) => (options.prices ? `${box.name}: ${show(amount(product, box), product, box)}` : box.name)).join(" · "),
            price: !options.prices ? "" : least < most ? t("price_from", { price }) : price,
          });
        }
      }
      if (!items.length) { if (mine === request.current) setData("empty"); return; }
      const image = await loadLogo(logo);
      const { url, pages } = await catalogPreview(items, headOf(image));
      if (mine === request.current) setData({ items, url, pages, logo: image, load: options });
    } catch (error) {
      console.error(error);
      if (mine === request.current) { setData(null); notify("error_load", true); }
    }
  }, [store, options, categories, logo, hasStock, business]);
  useEffect(() => { if (shown) void load(); }, [load, shown]);

  const ready = data !== null && typeof data === "object" ? data : null;
  // While what was just chosen is being prepared, the one before cannot be sent.
  const isCurrent = ready?.load === options;
  const toggle = (id: string, on: boolean) => change({ off: on ? options.off.filter((one) => one !== id) : [...options.off, id] });
  async function make() {
    try {
      return pdfFile(fileText(t("catalog_file", { business: business.name })), await catalogPdf(ready!.items, headOf(ready!.logo), setProgress));
    } finally {
      setProgress(0);
    }
  }
  return (
    <div className="stack">
      <section className="panel stack">
        <p className="muted">{t("catalog_hint")}</p>
        {categories.length > 0 && (
          <div className="field" role="group" aria-label={t("catalog_categories")}>
            <span className="field-label">{t("catalog_categories")}</span>
            <div className="segments">
              {[...categories, { id: "", name: t("category_none"), color: undefined }].map((one) => (
                <button type="button" key={one.id} className="button" aria-pressed={!options.off.includes(one.id)} onClick={() => toggle(one.id, options.off.includes(one.id))}>{one.color && <i className="swatch" data-color={one.color} />}{one.name}</button>
              ))}
            </div>
          </div>
        )}
        <div>
          <label className="check"><input type="checkbox" checked={options.prices} onChange={(event) => change({ prices: event.target.checked })} /><span>{t("catalog_prices")}</span></label>
          {hasStock && <label className="check"><input type="checkbox" checked={options.inStock} onChange={(event) => change({ inStock: event.target.checked })} /><span>{t("catalog_in_stock")}</span></label>}
        </div>
        {options.prices && <ListField book={book} value={options.listId} onText={(listId) => change({ listId })} />}
      </section>
      <section className="panel stack">
        {data === null && <p className="muted">{t("loading_short")}</p>}
        {data === "empty" && <p>{t("catalog_empty")}</p>}
        {data === "many" && <p className="field-error">{t("catalog_many", { max: MAX_CATALOG })}</p>}
        {ready && (
          <>
            <p className="muted" aria-live="polite">{t("catalog_result", { count: formatScaled(ready.items.length * QUANTITY_SCALE, 3, business.numberFormat, { minDecimals: 0 }), pages: ready.pages })}</p>
            <div className="sheet"><img src={ready.url} alt={t("print_first")} /></div>
          </>
        )}
        {working && progress > 0 && <progress max={1} value={progress} aria-label={t("print_working")} />}
        {buttons(make, !isCurrent)}
      </section>
    </div>
  );
}
