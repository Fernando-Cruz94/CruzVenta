import { useCallback, useEffect, useRef, useState } from "react";
import type { Customer } from "@cruzventa/core";
import { Icon } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { HomeTitle } from "./BillParts.tsx";
import { CustomerDialog, CustomerView } from "./CustomerDialogs.tsx";
import { PointsRuleDialog } from "./PointsDialogs.tsx";

const PAGE = 50;
type Dialog = { kind: "view" | "edit"; customer: Customer } | { kind: "new" } | { kind: "points" };

/** The people who buy, with what each one bought. */
export function Customers() {
  const { store, go, t, allow } = useApp();
  useBack(true, () => go("home"));
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [list, setList] = useState<{ items: Customer[]; total: number; any: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    try {
      const [items, total, all] = await Promise.all([store.customers.list({ text, limit }), store.customers.count(text), store.customers.count()]);
      if (mine === request.current) { setList({ items, total, any: all > 0 }); setFailed(false); }
    } catch (error) {
      console.error(error);
      if (mine === request.current) setFailed(true);
    }
  }, [store, text, limit]);
  useEffect(() => void load(), [load]);

  return (
    <div className="page">
      <div className="stack narrow">
        <HomeTitle title={t("customers")} onBack={() => go("home")} />
        <button type="button" className="button primary large" onClick={() => setDialog({ kind: "new" })}><Icon name="plus" />{t("customer_new")}</button>
        <button type="button" className="button" onClick={() => void allow("promotions").then((yes) => { if (yes) setDialog({ kind: "points" }); })}>{t("points")}</button>
        {list?.any && <input className="input" type="search" autoComplete="off" placeholder={t("customer_search")} aria-label={t("customer_search")} value={text} onChange={(event) => { setText(event.target.value); setLimit(PAGE); }} />}
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>}
        {!failed && list && (
          <>
            {!list.items.length && <p className="muted">{t(list.any ? "customers_not_found" : "customers_empty")}</p>}
            {list.items.length > 0 && (
              <>
                <span className="muted" aria-live="polite">{list.total === 1 ? t("customers_count_one") : t("customers_count", { count: list.total })}</span>
                <div className="panel flush">
                  {list.items.map((one) => (
                    <button type="button" key={one.id} className="sale-row" onClick={() => setDialog({ kind: "view", customer: one })}><span><strong>{one.name}</strong><small>{[one.phone, one.notes].filter(Boolean).join(" · ")}</small></span></button>
                  ))}
                </div>
              </>
            )}
            {list.total > list.items.length && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
          </>
        )}
      </div>
      {dialog?.kind === "view" && <CustomerView customer={dialog.customer} onClose={() => setDialog(null)} onEdit={() => setDialog({ kind: "edit", customer: dialog.customer })} />}
      {dialog?.kind === "points" && <PointsRuleDialog onClose={() => setDialog(null)} />}
      {dialog && (dialog.kind === "edit" || dialog.kind === "new") && (
        <CustomerDialog customer={dialog.kind === "edit" ? dialog.customer : null} start={dialog.kind === "new" && list && !list.items.length ? text.trim() : undefined} onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); void load(); }} onRemoved={() => { setDialog(null); void load(); }} />
      )}
    </div>
  );
}
