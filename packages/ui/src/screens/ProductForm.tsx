import { useRef, useState, type FormEvent } from "react";
import {
  checkProduct, formatMoney, formatScaled, getCurrency, parseMoney, taxOf, unitProfit,
  type Category, type Issue, type Product, type ProductInput, type Tax,
} from "@cruzventa/core";
import { StoreError, type PhotoChange } from "@cruzventa/db";
import { Icon, SelectField, TextField } from "../components.tsx";
import { useApp, useBack, useDirty } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import { shrinkPhoto } from "../photo.ts";
import { CategoryDialog } from "./Categories.tsx";
import { ProductPhoto } from "./ProductPhoto.tsx";

type ProductIssues = Partial<Record<keyof ProductInput, Issue | "code_taken">>;

export function ProductForm({ product, categoryId, categories, taxes, onSaved, onRemoved, onClose, onCategory }: {
  product: Product | null;
  /** Category to start a new product with. */
  categoryId: string | null;
  categories: Category[];
  taxes: Tax[];
  onSaved(product: Product): void;
  onRemoved(): void;
  onClose(): void;
  onCategory(): Promise<void>;
}) {
  const { store, platform, business, t, notify, ask, confirmLeave } = useApp();
  const { saving, run } = useSaving();
  const form = useRef<HTMLFormElement>(null);
  const { decimals } = getCurrency(business.baseCurrency);
  const format = business.numberFormat;
  const write = (amount: number) => formatScaled(amount, decimals, format);
  const money = (amount: number) => formatMoney(amount, business.baseCurrency, format, business.secondCurrency);

  const [draft, setDraft] = useState({
    name: product?.name ?? "",
    code: product?.code ?? "",
    categoryId: product ? product.categoryId : categoryId,
    taxId: product?.taxId ?? null,
    cost: product?.cost ? write(product.cost) : "",
    price: product ? write(product.price) : "",
  });
  const [photo, setPhoto] = useState<PhotoChange>(undefined);
  const [dirty, setDirty] = useState(false);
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
    const input: ProductInput = { ...draft, code: draft.code.trim() || null, cost: cost ?? -1, price: price ?? -1 };
    const found = checkProduct(input);
    setIssues(found);
    if (Object.keys(found).length) return focusFirstError(form.current);
    void run(async () => {
      try {
        const saved = await store.saveProduct(input, product?.id, photo);
        setDirty(false);
        notify("saved");
        onSaved(saved);
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "code_taken")) throw error;
        setIssues({ code: "code_taken" });
        focusFirstError(form.current);
      }
    });
  }
  async function remove() {
    if (!product) return;
    if (!(await ask({ title: t("product_remove_title", { name: product.name }), body: t("product_remove_body"), yes: t("remove"), danger: true }))) return;
    await run(async () => { await store.deleteProduct(product.id); setDirty(false); notify("product_removed"); onRemoved(); });
  }

  const problem = (key: keyof ProductInput) => {
    const issue = issues[key];
    return issue && t(issueKey(issue), { example: write(12.5 * 10 ** decimals) });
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
          <TextField label={t("product_name")} maxLength={80} autoFocus={!product} value={draft.name} error={problem("name")} onText={(name) => change({ name })} />
          <div className="pair">
            <TextField label={t("product_cost")} aside={t("optional")} inputMode="decimal" value={draft.cost} error={problem("cost")} onBlur={() => tidy("cost")} onText={(text) => change({ cost: text })} />
            <TextField label={t(taxRate && !included ? "product_price_before_tax" : "product_price")} inputMode="decimal" value={draft.price} error={problem("price")} onBlur={() => tidy("price")} onText={(text) => change({ price: text })} />
          </div>
          <Earnings cost={cost} price={price} taxRate={taxRate} included={included} money={money} />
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
          <TextField label={t("product_code")} aside={t("optional")} maxLength={64} value={draft.code} error={problem("code")} onText={(code) => change({ code })}
            onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
          {taxes.length > 0 && (
            <SelectField label={t("product_tax")} value={draft.taxId ?? ""} onText={(id) => change({ taxId: id || null })}
              options={[{ value: "", label: t("product_tax_none") }, ...taxes.map((tax) => ({ value: tax.id, label: tax.name }))]} />
          )}
          {product && <button type="button" className="button danger" onClick={() => void remove()}>{t("product_remove")}</button>}
        </div>
        <div className="editor-foot">
          <button className="button primary large" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button>
        </div>
      </form>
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

function Earnings({ cost, price, taxRate, included, money }: {
  cost: number | null; price: number | null; taxRate: number; included: boolean; money(amount: number): string;
}) {
  const { t, business } = useApp();
  if (!cost || price === null) return <p className="profit">{t("product_profit_unknown")}</p>;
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
