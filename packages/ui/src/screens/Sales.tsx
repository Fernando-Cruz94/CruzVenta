import { useCallback, useEffect, useState } from "react";
import type { Sale, SaleDetail } from "@cruzventa/db";
import { useApp } from "../context.tsx";
import { SaleDialog, SaleRows } from "./SaleDialog.tsx";

const PAGE = 50;

/** Finished sales. They never change: cancelling or returning adds something new. */
export function Sales() {
  const { store, t, notify } = useApp();
  const [list, setList] = useState<{ items: Sale[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<SaleDetail | null>(null);

  const load = useCallback(async (limit: number) => {
    try {
      const [items, total] = await Promise.all([store.sales.list(limit), store.sales.count()]);
      setList({ items, total });
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store]);
  useEffect(() => void load(PAGE), [load]);

  const show = (id: string) => store.sales.get(id).then(setOpen, (error: unknown) => { console.error(error); notify("error_load", true); });

  return (
    <div className="page">
      <div className="stack narrow">
        <div>
          <h1 tabIndex={-1}>{t("sales_title")}</h1>
          <span className="muted">{list ? (list.total === 1 ? t("sales_count_one") : t("sales_count", { count: list.total })) : ""}</span>
        </div>
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load(PAGE)}>{t("retry")}</button></div>}
        {!failed && list && !list.total && <div className="empty"><h2>{t("sales_empty_title")}</h2><p className="muted">{t("sales_empty_body")}</p></div>}
        {!failed && list && list.total > 0 && (
          <SaleRows named sales={list.items} onPick={(id) => void show(id)} />
        )}
        {!failed && list && list.items.length < list.total && (
          <button type="button" className="button" onClick={() => void load(list.items.length + PAGE)}>{t("show_more")}</button>
        )}
      </div>
      {open && <SaleDialog sale={open} onSale={setOpen} onClose={() => setOpen(null)} onChanged={() => void load(Math.max(PAGE, list?.items.length ?? 0))} />}
    </div>
  );
}
