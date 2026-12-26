import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import {
  checkPromotion, PROMOTION_KINDS, PROMOTION_SCOPES,
  type Category, type Presentation, type Product, type PromotionInput, type PromotionKind, type PromotionScope, type SoldItem,
} from "@cruzventa/core";
import type { SavedPromotion } from "@cruzventa/db";
import { Icon, Modal, Segments, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import { usePercent } from "./PriceListDialogs.tsx";
import { PresentationChoice } from "./SellDialogs.tsx";
import { useMoney, useSaveId } from "./ShiftDialogs.tsx";
import { ProductPicker } from "./StockDialogs.tsx";

interface Chosen extends SoldItem {
  name: string;
}
const isSame = (a: SoldItem, b: SoldItem) => a.productId === b.productId && a.presentationId === b.presentationId;
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const whole = (text: string) => (/^\d{1,4}$/.test(text.trim()) ? Number(text) : 0);

/** Opens the list of products, and can say that one is missing. */
function PickButton({ label, error, onClick }: { label: string; error?: string | false; onClick(): void }) {
  const id = useId();
  return (
    <div className="field">
      <button type="button" className="button" aria-invalid={Boolean(error)} aria-describedby={error ? id : undefined} onClick={onClick}><Icon name="plus" />{label}</button>
      {error && <span id={id} className="field-error">{error}</span>}
    </div>
  );
}

/** Creates or changes a promotion. It only asks for what its kind needs. */
export function PromotionDialog({ promotion, onClose, onSaved }: { promotion: SavedPromotion | null; onClose(): void; onSaved(): void }) {
  const { store, business: { baseCurrency: base }, language, t, notify, ask } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const percent = usePercent();
  const newId = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  useEffect(() => { store.listCategories().then(setCategories, console.error); }, [store]);
  const [draft, setDraft] = useState(() => ({
    name: promotion?.name ?? "", kind: promotion?.kind ?? ("off" as PromotionKind), valueKind: promotion?.valueKind ?? ("percent" as const),
    value: !promotion || promotion.kind === "bundle" ? "" : promotion.valueKind === "percent" ? percent.write(promotion.value) : money.write(promotion.value, base),
    buy: promotion?.buy ? String(promotion.buy) : "2", get: promotion?.get ? String(promotion.get) : "1",
    scope: promotion?.scope ?? ("products" as PromotionScope), categoryId: promotion?.categoryName ? promotion.categoryId : null,
    items: promotion?.items.map((item, n): Chosen => ({ ...item, name: promotion.itemNames[n]! })) ?? [],
    reward: promotion?.reward ? { ...promotion.reward, name: promotion.rewardName! } : null as Chosen | null,
    minTotal: promotion?.minTotal ? money.write(promotion.minTotal, base) : "", fromDay: promotion?.fromDay ?? "", toDay: promotion?.toDay ?? "", days: promotion?.days ?? [], active: promotion?.active ?? true,
  }));
  const change = (part: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...part }));
  const [checked, setChecked] = useState(false);
  /** Which list a product is being chosen for, and the product, once it has to be said in which presentation. */
  const [picking, setPicking] = useState<{ to: "items" | "reward"; product?: Product } | null>(null);
  const weekdays = useMemo(() => {
    const short = new Intl.DateTimeFormat(language, { weekday: "short", timeZone: "UTC" });
    const long = new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" });
    // The 4th of January of 1970 was a Sunday.
    return WEEK.map((day) => ({ day, short: short.format(new Date((3 + day) * 86_400_000)), long: long.format(new Date((3 + day) * 86_400_000)) }));
  }, [language]);

  const { kind, scope } = draft;
  const inGroups = kind === "bundle" || kind === "gift";
  const byPercent = kind === "gift" || draft.valueKind === "percent";
  const input: PromotionInput = {
    ...draft, value: kind === "bundle" ? 0 : (byPercent ? percent.read(draft.value) : money.read(draft.value, base)) ?? -1, buy: whole(draft.buy), get: whole(draft.get),
    valueKind: kind === "gift" ? "percent" : draft.valueKind, minTotal: money.read(draft.minTotal, base) ?? -1, fromDay: draft.fromDay || null, toDay: draft.toDay || null,
  };
  const issues = checkPromotion(input);
  const problem = (key: keyof PromotionInput) => checked && issues[key] && t(issueKey(issues[key]), { example: money.example(base) });

  function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    setChecked(true);
    if (Object.keys(issues).length) return focusFirstError(form.current);
    void run(async () => { await store.prices.savePromotion(input, promotion?.id ?? newId); notify("saved"); onSaved(); });
  }
  async function remove() {
    if (!(await ask({ title: t("customer_remove_title", { name: promotion!.name }), body: t("promo_remove_body"), yes: t("remove"), danger: true }))) return;
    await run(async () => { await store.prices.removePromotion(promotion!.id); onSaved(); });
  }
  function choose(product: Product, presentation: Presentation | null) {
    const chosen = { productId: product.id, presentationId: presentation?.id ?? null, name: presentation ? `${product.name} · ${presentation.name}` : product.name };
    if (picking?.to === "reward") change({ reward: chosen });
    else if (!draft.items.some((one) => isSame(one, chosen))) change({ items: [...draft.items, chosen] });
    setPicking(null);
  }
  const pick = (product: Product) => (product.presentationCount > 0 ? setPicking({ to: picking!.to, product }) : choose(product, null));
  const chosenRow = (one: Chosen, onRemove: () => void) => (
    <div className="list-row" key={`${one.productId} ${one.presentationId}`}><span>{one.name}</span>
      <button type="button" className="button icon-only" aria-label={`${t("remove")}: ${one.name}`} onClick={onRemove}><Icon name="close" /></button></div>
  );

  return (
    <>
      <Modal wide title={t(promotion ? "promo_edit" : "promo_new")} onClose={() => { if (!saving) onClose(); }}>
        <form className="stack" onSubmit={submit} noValidate ref={form}>
          <TextField label={t("product_name")} data-start maxLength={60} note={t("promo_name_hint")} value={draft.name} onText={(name) => change({ name })} error={problem("name")} />
          <SelectField label={t("promo_kind")} value={kind} onText={(next) => { change({ kind: next as PromotionKind, value: next === "gift" ? "100" : "" }); setChecked(false); }} note={t(`promo_kind_${kind}_hint`)}
            options={PROMOTION_KINDS.map((value) => ({ value, label: t(`promo_kind_${value}`) }))} />
          {inGroups && (
            <div className="pair">
              <TextField label={t(kind === "bundle" ? "promo_takes" : "promo_buys")} inputMode="numeric" value={draft.buy} onText={(buy) => change({ buy })} error={problem("buy")} />
              <TextField label={t(kind === "bundle" ? "promo_pays" : "promo_gets")} inputMode="numeric" value={draft.get} onText={(get) => change({ get })} error={problem("get") && t(kind === "bundle" ? "issue_promo_pays" : "issue_promo_units")} />
            </div>
          )}
          {kind !== "total" && (
            <>
              <Segments label={t(kind === "gift" ? "promo_scope_buy" : "promo_scope")} value={scope} onPick={(next) => change({ scope: next })} options={PROMOTION_SCOPES.map((value) => ({ value, label: t(`promo_scope_${value}`) }))} />
              {scope === "category" && <SelectField label={t("product_category")} value={draft.categoryId ?? ""} onText={(id) => change({ categoryId: id || null })} error={problem("categoryId")}
                options={[{ value: "", label: "—" }, ...categories.map((one) => ({ value: one.id, label: one.name }))]} />}
              {scope === "products" && (
                <div>
                  {draft.items.map((one) => chosenRow(one, () => change({ items: draft.items.filter((other) => other !== one) })))}
                  <PickButton label={t("promo_add_product")} error={problem("items")} onClick={() => setPicking({ to: "items" })} />
                </div>
              )}
              {scope !== "products" && (inGroups || draft.valueKind === "amount") && <p className="field-note">{t("promo_units_only")}</p>}
            </>
          )}
          {kind === "gift" && (
            <div className="field">
              <span className="field-label">{t("promo_reward")}</span>
              {draft.reward && chosenRow(draft.reward, () => change({ reward: null }))}
              {!draft.reward && <PickButton label={t("promo_reward_choose")} error={problem("reward")} onClick={() => setPicking({ to: "reward" })} />}
            </div>
          )}
          {kind === "total" && <TextField label={t("promo_min_total")} inputMode="decimal" value={draft.minTotal} onText={(minTotal) => change({ minTotal })} error={problem("minTotal")} />}
          {(kind === "off" || kind === "total") && <Segments label={t("discount_kind")} value={draft.valueKind} onPick={(valueKind) => change({ valueKind, value: "" })}
            options={[{ value: "percent", label: t("discount_percent") }, { value: "amount", label: t(kind === "off" ? "promo_amount_each" : "discount_amount") }]} />}
          {kind !== "bundle" && <TextField label={t(kind === "gift" ? "promo_reward_percent" : byPercent ? "discount_percent" : "discount_amount")} note={kind === "gift" ? t("promo_reward_percent_hint") : undefined} inputMode="decimal"
            value={draft.value} onText={(value) => change({ value })} error={problem("value")} />}
          <section className="group">
            <h3>{t("promo_when")}</h3>
            <div className="pair">
              <TextField label={t("period_from")} aside={t("optional")} type="date" value={draft.fromDay} onText={(fromDay) => change({ fromDay })} error={problem("fromDay")} />
              <TextField label={t("period_to")} aside={t("optional")} type="date" value={draft.toDay} onText={(toDay) => change({ toDay })} error={problem("toDay")} />
            </div>
            <div className="field" role="group" aria-label={t("promo_days")}>
              <span className="field-label">{t("promo_days")}</span>
              <div className="days">
                {weekdays.map(({ day, short, long }) => (
                  <button type="button" key={day} className="button" aria-label={long} aria-pressed={draft.days.includes(day)}
                    onClick={() => change({ days: draft.days.includes(day) ? draft.days.filter((one) => one !== day) : [...draft.days, day] })}>{short}</button>
                ))}
              </div>
              <span className="field-note">{t("promo_days_hint")}</span>
            </div>
            <label className="check"><input type="checkbox" checked={draft.active} onChange={(event) => change({ active: event.target.checked })} /><span>{t("promo_active")}<br /><small className="muted">{t("promo_active_hint")}</small></span></label>
          </section>
          {promotion && <button type="button" className="button danger" onClick={() => void remove()}>{t("promo_remove")}</button>}
          <div className="actions"><button type="button" className="button" onClick={onClose}>{t("cancel")}</button><button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button></div>
        </form>
      </Modal>
      {picking && !picking.product && <ProductPicker title={t(picking.to === "reward" ? "promo_reward_choose" : "promo_add_product")} onClose={() => setPicking(null)} onPick={pick} onUnknown={() => notify("products_not_found")} />}
      {picking?.product && <PresentationChoice product={picking.product} onClose={() => setPicking(null)} onPick={(presentation) => choose(picking.product!, presentation)} />}
    </>
  );
}
