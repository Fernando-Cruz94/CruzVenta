import { useCallback, useEffect, useState } from "react";
import type { Product } from "@cruzventa/core";
import type { TodaySummary } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { useApp } from "../context.tsx";
import { periodMarks } from "../periods.ts";
import { CopyReminder, ForgottenShift } from "./Notices.tsx";
import { useMoney } from "./ShiftDialogs.tsx";
import { useStockText } from "./StockDialogs.tsx";

const SHOWN = 5;

/** How the day is going, and the way to what is used the most. */
export function Home() {
  const { store, business, shift, shiftForgotten, go, t } = useApp();
  const money = useMoney();
  const stockText = useStockText();
  const { dateTime } = useDates();
  const [data, setData] = useState<{ today: TodaySummary; low: Product[]; lowCount: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const base = business.baseCurrency;

  const load = useCallback(async () => {
    try {
      const [from, to] = periodMarks("today", new Date(), "", "")!.marks;
      const [today, low, lowCount] = await Promise.all([
        store.reports.today(from!, to!, base), store.listProducts({ low: true, limit: SHOWN }), store.countProducts({ low: true }),
      ]);
      setData({ today, low, lowCount });
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store, base]);
  useEffect(() => void load(), [load]);

  const sold = data?.today.sold;
  return (
    <div className="page">
      <div className="stack narrow">
        <h1 tabIndex={-1}>{t("nav_home")}</h1>
        <ForgottenShift link />
        <CopyReminder />
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>}
        {data && !failed && (
          <>
            <div className="figures">
              <section className="panel figure">
                <h2>{t("home_today")}</h2>
                <b>{sold ? money.show(sold.total, base) : data.today.count}</b>
                {sold && <span className="muted">{data.today.count === 1 ? t("sales_count_one") : t("sales_count", { count: data.today.count })}</span>}
              </section>
              {sold && (
                <section className="panel figure">
                  <h2>{t("home_profit")}</h2>
                  <b className={(sold.profit ?? 0) < 0 ? "loss" : undefined}>{sold.profit === null && sold.unknown !== 0 ? "—" : money.show(sold.profit ?? 0, base)}</b>
                  {sold.unknown !== 0 && <span className="muted">{t("report_unknown", { amount: money.show(sold.unknown, base) })}</span>}
                </section>
              )}
            </div>
            <div className="cash-actions">
              <button type="button" className="button primary" onClick={() => go("sell")}>{t("nav_sell")}</button>
              <button type="button" className="button" onClick={() => go("cash")}>{t(shift ? "cut_start" : "shift_open")}</button>
              <button type="button" className="button" onClick={() => go("sales")}>{t("sales_title")}</button>
              <button type="button" className="button" onClick={() => go("reports")}>{t("reports")}</button>
            </div>
            {!shiftForgotten && <p className="muted">{shift ? t("home_shift_open", { number: shift.number, date: dateTime(shift.openedAt) }) : t("shift_none_title")}</p>}
            <section className="panel">
              <h2>{t("home_low")}</h2>
              {!data.lowCount && <p className="muted">{t("home_low_none")}</p>}
              {data.low.map((product) => (
                <div className="detail-row" key={product.id}><span>{product.name}</span><span className={product.stock! > 0 ? undefined : "loss"}>{stockText(product.stock!, product.unit)}</span></div>
              ))}
              {data.lowCount > 0 && <div className="actions"><button type="button" className="button" onClick={() => go("stock")}>{t("home_low_all", { count: data.lowCount })}</button></div>}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
