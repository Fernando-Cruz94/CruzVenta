import { useCallback, useEffect, useState } from "react";
import { promotionState, type PriceList } from "@cruzventa/core";
import type { SavedPromotion } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Icon, Segments } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { readDay } from "../periods.ts";
import { AllowedOnly, HomeTitle } from "./BillParts.tsx";
import { ListDialog, usePercent } from "./PriceListDialogs.tsx";
import { PromotionDialog } from "./PromotionDialog.tsx";
import { useMoney } from "./ShiftDialogs.tsx";

/** What a promotion does and for what, in a few words. */
function usePromotionText() {
  const { business: { baseCurrency }, t } = useApp();
  const money = useMoney();
  const percent = usePercent();
  const { day } = useDates();
  const off = ({ valueKind, value }: SavedPromotion) => (valueKind === "percent" ? `${percent.write(value)}%` : money.show(value, baseCurrency));
  return {
    /** What it needed was removed from the catalog. */
    isBroken: (one: SavedPromotion) => (one.kind === "gift" && !one.reward) || (one.kind !== "total" && ((one.scope === "products" && !one.items.length) || (one.scope === "category" && !one.categoryName))),
    what: (one: SavedPromotion) => (one.kind === "off" ? t(one.valueKind === "percent" ? "promo_what_off" : "promo_what_off_each", { off: off(one) })
      : one.kind === "bundle" ? t("promo_what_bundle", { buy: one.buy, get: one.get })
        : one.kind === "total" ? t("promo_what_total", { off: off(one), min: money.show(one.minTotal, baseCurrency) })
          : t(one.value === 100_000 ? "promo_what_free" : "promo_what_gift", { buy: one.buy, get: one.get, name: one.rewardName ?? "—", ...(one.value !== 100_000 && { off: off(one) }) })),
    where: ({ kind, scope, itemNames, categoryName }: SavedPromotion) => (kind === "total" ? "" : scope === "all" ? t("promo_scope_all") : scope === "category" ? categoryName ?? "—"
      : `${itemNames.slice(0, 3).join(", ")}${itemNames.length > 3 ? ` +${itemNames.length - 3}` : ""}`),
    state: (one: SavedPromotion) => {
      const state = promotionState(one, new Date());
      return t(`promo_state_${state}`, state === "later" ? { date: day(readDay(one.fromDay!)!) } : state === "ended" ? { date: day(readDay(one.toDay!)!) } : {});
    },
    used: ({ sales, amount }: SavedPromotion) => (sales ? t(sales === 1 ? "promo_used_one" : "promo_used", { count: sales, amount: money.show(amount, baseCurrency) }) : ""),
  };
}

export function Promotions() {
  const { t, go } = useApp();
  useBack(true, () => go("home"));
  return <AllowedOnly action="promotions" title={t("promotions")} message={t("promotions_owner")}><Panel /></AllowedOnly>;
}

const TABS = ["promotions", "lists"] as const;

function Panel() {
  const { store, go, t } = useApp();
  const text = usePromotionText();
  const percent = usePercent();
  const [tab, setTab] = useState<(typeof TABS)[number]>("promotions");
  const [data, setData] = useState<{ promotions: SavedPromotion[]; lists: PriceList[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<{ promotion: SavedPromotion | null } | { list: PriceList | null } | null>(null);
  const load = useCallback(async () => {
    try {
      const [promotions, lists] = await Promise.all([store.prices.promotions(), store.prices.lists()]);
      setData({ promotions, lists });
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store]);
  useEffect(() => void load(), [load]);
  const saved = () => { setDialog(null); void load(); };
  return (
    <div className="page">
      <div className="stack narrow">
        <HomeTitle title={t("promotions")} onBack={() => go("home")} />
        <Segments label={t("activity_show")} value={tab} onPick={(next) => setTab(next)} options={TABS.map((value) => ({ value, label: t(value) }))} />
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>}
        {!failed && data && tab === "promotions" && (
          <>
            <button type="button" className="button primary large" onClick={() => setDialog({ promotion: null })}><Icon name="plus" />{t("promo_new")}</button>
            <p className="muted">{t(data.promotions.length ? "promo_rule" : "promo_empty")}</p>
            {data.promotions.length > 0 && (
              <div className="panel flush">
                {data.promotions.map((one) => (
                  <button type="button" key={one.id} className="sale-row" onClick={() => setDialog({ promotion: one })}>
                    <span><strong>{one.name}</strong><small>{[text.what(one), text.where(one)].filter(Boolean).join(" · ")}</small>
                      {text.isBroken(one) ? <small className="loss">{t("promo_broken")}</small> : <small className={promotionState(one, new Date()) === "on" ? "promo" : undefined}>{text.state(one)}</small>}
                      {one.sales > 0 && <small>{text.used(one)}</small>}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {!failed && data && tab === "lists" && (
          <>
            <button type="button" className="button primary large" onClick={() => setDialog({ list: null })}><Icon name="plus" />{t("list_new")}</button>
            <p className="muted">{t("lists_hint")}</p>
            {data.lists.length > 0 && (
              <div className="panel flush">
                {data.lists.map((one) => (
                  <button type="button" key={one.id} className="sale-row" onClick={() => setDialog({ list: one })}>
                    <span><strong>{one.name}</strong><small>{one.percent ? t("promo_what_off", { off: `${percent.write(one.percent)}%` }) : t("list_only_written")}</small></span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {dialog && "promotion" in dialog && <PromotionDialog promotion={dialog.promotion} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog && "list" in dialog && <ListDialog list={dialog.list} onClose={() => setDialog(null)} onSaved={saved} />}
    </div>
  );
}
