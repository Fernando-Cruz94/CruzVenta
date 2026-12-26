import { useCallback, useEffect, useRef, useState } from "react";
import { ORDER_KINDS, type OrderKind } from "@cruzventa/core";
import type { Order } from "@cruzventa/db";
import { Segments } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { HomeTitle } from "./BillParts.tsx";
import { OrderDialog, OrderRows } from "./OrderDialogs.tsx";

const PAGE = 50;
type Kind = OrderKind | "all";
const isKind = (text: string | null): text is OrderKind => (ORDER_KINDS as readonly (string | null)[]).includes(text);

/** Quotes, orders and layaways. They are made while selling; here they are followed. */
export function Orders() {
  const { store, go, view, t } = useApp();
  useBack(true, () => go("home"));
  const [state, setState] = useState<"open" | "closed">("open");
  const [kind, setKind] = useState<Kind>(isKind(view) ? view : "all");
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [list, setList] = useState<{ items: Order[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    const query = { closed: state === "closed", kind: kind === "all" ? null : kind, text };
    try {
      const [items, total] = await Promise.all([store.orders.list({ ...query, limit }), store.orders.count(query)]);
      if (mine === request.current) { setList({ items, total }); setFailed(false); }
    } catch (error) {
      console.error(error);
      if (mine === request.current) setFailed(true);
    }
  }, [store, state, kind, text, limit]);
  useEffect(() => void load(), [load]);

  return (
    <div className="page">
      <div className="stack narrow">
        <HomeTitle title={t("orders")} onBack={() => go("home")} />
        <button type="button" className="button primary large" onClick={() => go("sell")}>{t("order_make")}</button>
        <p className="muted">{t("order_make_hint")}</p>
        <Segments label={t("order_state")} value={state} onPick={(next) => { setState(next); setLimit(PAGE); }} options={[{ value: "open", label: t("order_open") }, { value: "closed", label: t("order_closed") }]} />
        <Segments<Kind> label={t("order_what")} value={kind} onPick={(next) => { setKind(next); setLimit(PAGE); }}
          options={[{ value: "all", label: t("order_all") }, ...ORDER_KINDS.map((value) => ({ value, label: t(`order_many_${value}`) }))]} />
        <input className="input" type="search" autoComplete="off" placeholder={t("order_search")} aria-label={t("order_search")} value={text} onChange={(event) => { setText(event.target.value); setLimit(PAGE); }} />
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>}
        {!failed && list && (
          <>
            {!list.items.length && <p className="muted">{t("order_none")}</p>}
            {list.items.length > 0 && <OrderRows named orders={list.items} onPick={setOpen} />}
            {list.total > list.items.length && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
          </>
        )}
      </div>
      {open && <OrderDialog key={open} id={open} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </div>
  );
}
