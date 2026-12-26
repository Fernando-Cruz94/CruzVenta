import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  checkProduct, formatMoney, formatScaled, getCurrency, parseMoney, taxOf, unitProfit, UNITS,
  type Category, type Issue, type PresentationInput, type Product, type ProductInput, type Tax, type Unit,
} from "@cruzventa/core";
import { StoreError, type ComboPart, type PhotoChange } from "@cruzventa/db";
import { Icon, SelectField, TextField } from "../components.tsx";
import { useApp, useBack, useDirty } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import { shrinkPhoto } from "../photo.ts";
import { PricesDialog } from "./BillDialogs.tsx";
import { CategoryDialog } from "./Categories.tsx";
import { useQuantity } from "../quantity.ts";
import { ComboDialog } from "./ComboDialog.tsx";
import { PresentationDialog } from "./PresentationDialog.tsx";
import { SpecialsDialog } from "./PriceListDialogs.tsx";
import { ProductPhoto } from "./ProductPhoto.tsx";
import { ScanButton } from "./Scanner.tsx";
import { StockDialog, useStockText } from "./StockDialogs.tsx";
import { MakeVariantsDialog } from "./VariantDialogs.tsx";

/** What to do right after saving. */
export type FormNext = "variants" | "combo";

type ProductIssues = Partial<Record<keyof ProductInput, Issue | "code_taken">>;

export function ProductForm({ product, code: newCode = "", categoryId, categories, taxes, next, onSaved, onGroup, onRemoved, onClose, onCategory, onStock }: {
  product: Product | null;
  /** Code to start a new product with. */
  code?: string;
  /** Category to start a new product with. */
  categoryId: string | null;
  categories: Category[];
  taxes: Tax[];
  next?: FormNext;
  onSaved(product: Product, next?: FormNext): void;
  /** Shows all the variants together. */
  onGroup(groupId: string): void;
  onRemoved(): void;
  onClose(): void;
  onCategory(): Promise<void>;
  onStock(): void;
}) {
  const { store, platform, business, t, notify, ask, confirmLeave, can, uses, go } = useApp();
  const showsCost = can("costs");
  const { saving, run } = useSaving();
  const quantity = useQuantity();
  const stockText = useStockText();
  const form = useRef<HTMLFormElement>(null);
  const { decimals } = getCurrency(business.baseCurrency);
  const format = business.numberFormat;
  const write = (amount: number) => formatScaled(amount, decimals, format);
  const money = (amount: number) => formatMoney(amount, business.baseCurrency, format, business.secondCurrency);

  const [draft, setDraft] = useState({
    name: product?.name ?? "",
    code: product?.code ?? newCode,
    categoryId: product ? product.categoryId : categoryId,
    taxId: product?.taxId ?? null,
    cost: product?.cost ? write(product.cost) : "",
    price: product ? write(product.price) : "",
    unit: product?.unit ?? ("unit" as Unit),
    tracked: product ? product.stock !== null : false,
    startStock: "",
    minStock: product?.minStock != null ? quantity.write(product.minStock) : "",
  });
  // Moved from here, the stock changes while the form is open.
  const [current, setCurrent] = useState(product);
  const [showStock, setShowStock] = useState(false);
  const [showPrices, setShowPrices] = useState(false);
  const [showSpecials, setShowSpecials] = useState(false);
  const isTracked = current !== null && current.stock !== null;
  /** Undefined until they are read: saving then leaves them as they are. */
  const [presentations, setPresentations] = useState<PresentationInput[] | undefined>(product?.presentationCount ? undefined : []);
  const [presentation, setPresentation] = useState<{ value: PresentationInput | null } | null>(null);
  useEffect(() => {
    if (!product?.presentationCount) return;
    // Only the first time: after a lock, what was changed here must stay.
    store.presentations(product.id).then((found) => setPresentations((now) => now ?? found), (error: unknown) => { console.error(error); notify("presentations_failed", true); });
  }, [store, product, notify]);
  const isCombo = Boolean(product?.comboCount);
  const [parts, setParts] = useState<ComboPart[]>([]);
  useEffect(() => {
    if (isCombo) store.combos.items(product!.id).then(setParts, (error: unknown) => { console.error(error); notify("error_load", true); });
  }, [store, product, isCombo, notify]);
  const [doing, setDoing] = useState<FormNext | undefined>(next);
  const [photo, setPhoto] = useState<PhotoChange>(undefined);
  const [dirty, setDirty] = useState(newCode !== "");
  const [issues, setIssues] = useState<ProductIssues>({});
  const [newCategory, setNewCategory] = useState(false);
  useDirty("product", dirty);

  const close = async () => { if (await confirmLeave()) onClose(); };
  useBack(true, () => void close());

  function change(values: Partial<typeof draft>) {
    setDraft((old) => ({ ...old, ...values }));
    setIssues((old) => Object.fromEntries(Object.entries(old).filter(([key]) => !(key in values))));
    setDirty(true);
  }
  /** Shows "4000" as "4,000.00" once the person leaves the field. */
  function tidy(key: "cost" | "price") {
    const amount = parseMoney(draft[key], decimals, format);
    if (amount !== null) setDraft((old) => ({ ...old, [key]: write(amount) }));
  }
  async function pickPhoto(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      setPhoto(await shrinkPhoto(file));
      setDirty(true);
    } catch (error) {
      console.error(error);
      notify("photo_failed", true);
    }
  }

  const cost = draft.cost.trim() ? parseMoney(draft.cost, decimals, format) : 0;
  const price = parseMoney(draft.price, decimals, format);

  function submit(event: FormEvent) {
    event.preventDefault();
    save();
  }
  /** Something that starts from a product needs it saved first. */
  function save(then?: FormNext) {
    const amount = (text: string) => quantity.read(text) ?? -1;
    const input: ProductInput = {
      name: draft.name, categoryId: draft.categoryId, taxId: draft.taxId, code: draft.code.trim() || null, cost: cost ?? -1, price: price ?? -1,
      unit: draft.unit, tracked: draft.tracked, presentations,
      ...(draft.tracked && !isTracked && { startStock: draft.startStock.trim() ? amount(draft.startStock) : 0 }),
      ...(draft.tracked && { minStock: draft.minStock.trim() ? amount(draft.minStock) : null }),
    };
    const found = checkProduct(input);
    setIssues(found);
    if (Object.keys(found).length) return focusFirstError(form.current);
    void run(async () => {
      try {
        const saved = await store.saveProduct(input, product?.id, photo);
        setDirty(false);
        if (!then) notify("saved");
        onSaved(saved, then);
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "code_taken")) throw error;
        if (error.detail !== null && error.detail !== input.code) {
          const owner = presentations?.find((item) => item.code?.trim() === error.detail);
          notify("issue_code_taken", true);
          if (owner) return setPresentation({ value: owner });
        }
        setIssues({ code: "code_taken" });
        focusFirstError(form.current);
      }
    });
  }
  async function remove() {
    if (!product) return;
    if (!(await ask({ title: t("product_remove_title", { name: product.name }), body: t("product_remove_body"), yes: t("remove"), danger: true }))) return;
    await run(async () => {
      try {
        await store.deleteProduct(product.id);
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "in_combo")) throw error;
        return notify("combo_has_it", true);
      }
      setDirty(false);
      notify("product_removed");
      onRemoved();
    });
  }

  const problem = (key: keyof ProductInput) => {
    const issue = issues[key];
    return issue && t(issueKey(issue), { example: issue === "stock_quantity" ? quantity.write(12_000) : write(12.5 * 10 ** decimals) });
  };
  const taxRate = taxes.find((tax) => tax.id === draft.taxId)?.rate ?? 0;
  const included = business.pricesIncludeTax;
  const category = categories.find((c) => c.id === draft.categoryId);
  const hasPhoto = photo === undefined ? Boolean(product?.photoVersion) : photo !== null;

  return (
    <>
      <form ref={form} onSubmit={submit} noValidate>
        <div className="editor-body">
          <div className="row">
            <h2>{t(product ? "product_edit" : "product_new")}</h2>
            <button type="button" className="button icon-only" aria-label={t("close")} onClick={() => void close()}><Icon name="close" /></button>
          </div>
          <TextField label={t("product_name")} maxLength={80} autoFocus={!product} readOnly={Boolean(product?.groupId)} note={product?.groupId ? t("variants_name_hint") : undefined} value={draft.name} error={problem("name")} onText={(name) => change({ name })} />
          {product?.groupId && <button type="button" className="button" onClick={() => onGroup(product.groupId!)}>{t("variants_see")}</button>}
          <div className="pair">
            {showsCost && !isCombo && <TextField label={t("product_cost")} aside={t("optional")} inputMode="decimal" value={draft.cost} error={problem("cost")} onBlur={() => tidy("cost")} onText={(text) => change({ cost: text })} />}
            <TextField label={t(taxRate && !included ? "product_price_before_tax" : "product_price")} inputMode="decimal" value={draft.price} error={problem("price")} onBlur={() => tidy("price")} onText={(text) => change({ price: text })} />
          </div>
          {showsCost && <Earnings cost={cost} price={price} taxRate={taxRate} included={included} money={money} unknown={isCombo ? "combo_profit_unknown" : "product_profit_unknown"} />}
          {isCombo && (
            <section className="group">
              <h3>{t("combo_has")}</h3>
              {parts.map((part) => <div className="detail-row" key={part.productId}><span>{quantity.show(part.quantity, part.unit)} × {part.name}</span>{uses("stock") && <span className="muted">{part.stock !== null && stockText(part.stock, part.unit)}</span>}</div>)}
              <button type="button" className="button" onClick={() => save("combo")}>{t("combo_change")}</button>
            </section>
          )}
          {uses("promos") && product && <button type="button" className="button" onClick={() => setShowSpecials(true)}>{t("specials_open")}</button>}
          {showsCost && uses("bills") && product && !isCombo && <button type="button" className="button" onClick={() => setShowPrices(true)}>{t("prices_open")}</button>}
          <div className="field">
            <span className="field-label">{t("photo")}</span>
            <ProductPhoto size="big" product={product} override={photo} color={category?.color} name={draft.name} />
            <div className="segments">
              <PhotoButton label={t("photo_choose")} onPick={pickPhoto} />
              {platform.canTakePhoto && <PhotoButton label={t("photo_take")} camera onPick={pickPhoto} />}
              {hasPhoto && <button type="button" className="button" onClick={() => { setPhoto(null); setDirty(true); }}>{t("photo_remove")}</button>}
            </div>
          </div>
          <SelectField label={t("product_category")} value={draft.categoryId ?? ""} onText={(id) => change({ categoryId: id || null })}
            options={[{ value: "", label: t("category_none") }, ...categories.map((c) => ({ value: c.id, label: c.name }))]} />
          <button type="button" className="button" onClick={() => setNewCategory(true)}>{t("category_new")}</button>
          <div className="code-row">
            <TextField label={t("product_code")} aside={t("optional")} maxLength={64} value={draft.code} error={problem("code")} onText={(code) => change({ code })}
              onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
            <ScanButton onCode={async (code) => { change({ code }); return null; }} />
          </div>
          {uses("print") && product && <button type="button" className="button" onClick={() => go("print", `labels:${product.id}`)}>{t("labels_print")}</button>}
          {taxes.length > 0 && (
            <SelectField label={t("product_tax")} value={draft.taxId ?? ""} onText={(id) => change({ taxId: id || null })}
              options={[{ value: "", label: t("product_tax_none") }, ...taxes.map((tax) => ({ value: tax.id, label: tax.name }))]} />
          )}
          {!isCombo && <SelectField label={t("unit")} value={draft.unit} onText={(unit) => change({ unit: unit as Unit })} options={UNITS.map((unit) => ({ value: unit, label: t(`unit_${unit}`) }))} />}
          {uses("stock") && !isCombo && <section className="group">
            <h3>{t("stock")}</h3>
            {isTracked && draft.tracked && (
              <>
                <b className={current.stock! <= 0 ? "loss" : undefined}>{stockText(current.stock!, current.unit)}</b>
                <button type="button" className="button" onClick={() => setShowStock(true)}>{t("stock_open")}</button>
              </>
            )}
            <label className="check">
              <input type="checkbox" checked={draft.tracked} onChange={(event) => change({ tracked: event.target.checked })} />
              <span>{t("stock_track")}<br /><small className="muted">{t(isTracked && !draft.tracked ? "stock_untrack_hint" : "stock_track_hint")}</small></span>
            </label>
            {draft.tracked && !isTracked && (
              <TextField label={t("stock_now")} inputMode="decimal" placeholder={quantity.write(0)} value={draft.startStock} error={problem("startStock")} onText={(startStock) => change({ startStock })} />
            )}
            {draft.tracked && (
              <TextField label={t("stock_min")} aside={t("optional")} note={t("stock_min_hint")} inputMode="decimal" value={draft.minStock} error={problem("minStock")} onText={(minStock) => change({ minStock })} />
            )}
          </section>}
          {presentations && !isCombo && (
            <section className="group">
              <h3>{t("presentations")}</h3>
              <p className="field-note">{t("presentations_hint")}</p>
              {presentations.map((item) => (
                <div className="list-row" key={item.id}>
                  <span>{t("presentation_holds", { name: item.name, amount: quantity.show(item.units, draft.unit) })}<br /><b>{money(item.price)}</b></span>
                  <button type="button" className="button" onClick={() => setPresentation({ value: item })}>{t("edit")}</button>
                  <button type="button" className="button icon-only" aria-label={`${t("remove")}: ${item.name}`} onClick={() => { setPresentations(presentations.filter((one) => one !== item)); setDirty(true); }}><Icon name="close" /></button>
                </div>
              ))}
              <button type="button" className="button" onClick={() => setPresentation({ value: null })}>{t("presentation_new")}</button>
            </section>
          )}
          {uses("variants") && !product?.groupId && !isCombo && (
            <section className="group">
              <h3>{t("module_variants")}</h3>
              <button type="button" className="button" onClick={() => save("variants")}>{t("variants_make")}</button>
              {!draft.tracked && presentations?.length === 0 && <button type="button" className="button" onClick={() => save("combo")}>{t("combo_make")}</button>}
            </section>
          )}
          {product && <button type="button" className="button danger" onClick={() => void remove()}>{t("product_remove")}</button>}
        </div>
        <div className="editor-foot">
          <button className="button primary large" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button>
        </div>
      </form>
      {showPrices && product && <PricesDialog product={product} onClose={() => setShowPrices(false)} />}
      {showSpecials && product && <SpecialsDialog product={product} onClose={() => setShowSpecials(false)} />}
      {showStock && current && <StockDialog product={current} onClose={() => setShowStock(false)} onChanged={(fresh) => { setCurrent(fresh); onStock(); }} />}
      {presentation && (
        <PresentationDialog value={presentation.value} unit={draft.unit} cost={showsCost ? cost ?? 0 : 0} taxRate={taxRate} onClose={() => setPresentation(null)}
          onSave={(value) => {
            const old = presentations ?? [];
            setPresentations(old.some((item) => item.id === value.id) ? old.map((item) => (item.id === value.id ? value : item)) : [...old, value]);
            setPresentation(null);
            setDirty(true);
          }} />
      )}
      {doing === "variants" && product && <MakeVariantsDialog product={product} onClose={() => setDoing(undefined)} onMade={(groupId) => { onRemoved(); onGroup(groupId); }} />}
      {doing === "combo" && product && <ComboDialog product={product} onClose={() => setDoing(undefined)} onSaved={onRemoved} />}
      {newCategory && (
        <CategoryDialog category={null} used={categories.map((c) => c.color)} onClose={() => setNewCategory(false)}
          onSaved={(id) => { setNewCategory(false); void onCategory().then(() => change({ categoryId: id })); }} />
      )}
    </>
  );
}

function PhotoButton({ label, camera, onPick }: { label: string; camera?: boolean; onPick(input: HTMLInputElement): void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="button" onClick={() => input.current?.click()}>{label}</button>
      <input ref={input} type="file" hidden accept="image/*" capture={camera ? "environment" : undefined} onChange={(event) => onPick(event.currentTarget)} />
    </>
  );
}

function Earnings({ cost, price, taxRate, included, money, unknown }: {
  cost: number | null; price: number | null; taxRate: number; included: boolean; money(amount: number): string; unknown: "combo_profit_unknown" | "product_profit_unknown";
}) {
  const { t, business } = useApp();
  if (!cost || price === null) return <p className="profit">{t(unknown)}</p>;
  const { amount, marginPermille } = unitProfit(price, cost, taxRate, included);
  const tax = taxOf(price, taxRate, included);
  const loss = amount < 0;
  const percent = marginPermille !== null && !loss ? ` (${formatScaled(marginPermille, 1, business.numberFormat, { minDecimals: 0 })}%)` : "";
  return (
    <div className={loss ? "profit loss" : "profit"} aria-live="polite">
      {t(loss ? "product_loss" : "product_profit")}
      <b>{money(Math.abs(amount))}{percent}</b>
      {tax > 0 && t(included ? "product_tax_inside" : "product_tax_on_top", { amount: money(included ? tax : price + tax) })}
    </div>
  );
}
