import { useCallback, useEffect, useState } from "react";
import { freeStock, type Product } from "@cruzventa/core";
import type { Owed, Reminder, TodaySummary } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { useApp } from "../context.tsx";
import { periodMarks, writeDay } from "../periods.ts";
import { EXPIRY_DAYS, readDays, soonDay } from "./Expiry.tsx";
import { CopyReminder, ForgottenShift } from "./Notices.tsx";
import { useMoney } from "./ShiftDialogs.tsx";
import { useStockText } from "./StockDialogs.tsx";

const SHOWN = 5;

/** How the day is going, and the way to what is used the most. */
export function Home() {
  const { store, business, shift, shiftForgotten, go, can, uses, t } = useApp();
  const money = useMoney();
  const stockText = useStockText();
  const { dateTime } = useDates();
  const [data, setData] = useState<{ today: TodaySummary; low: Product[]; lowCount: number; bills: { owed: Owed; reminders: Reminder[] } | null; expiry: { expired: number; soon: number } | null; due: { orders: number; layaways: number } | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const base = business.baseCurrency;
  const seesBills = can("costs") && uses("bills");
  const hasStock = uses("stock");
  const hasExpiry = uses("expiry");
  const hasOrders = uses("orders");

  const load = useCallback(async () => {
    try {
      const [from, to] = periodMarks("today", new Date(), "", "")!.marks;
      const now = writeDay(new Date());
      const [today, low, lowCount, bills, expiry, due] = await Promise.all([
        store.reports.today(from!, to!, base), hasStock ? store.listProducts({ low: true, limit: SHOWN }) : [], hasStock ? store.countProducts({ low: true }) : 0,
        seesBills ? Promise.all([store.bills.owed(now), store.bills.reminders(now)]).then(([owed, reminders]) => ({ owed, reminders })) : null,
        hasExpiry ? store.getPreference(EXPIRY_DAYS).then((days) => store.expiry.count(now, soonDay(new Date(), readDays(days)))) : null,
        hasOrders ? store.orders.due(now) : null,
      ]);
      setData({ today, low, lowCount, bills, expiry, due });
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store, base, seesBills, hasStock, hasExpiry, hasOrders]);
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
                  <span className="muted">{t("home_profit_hint")}</span>
                  {sold.unknown !== 0 && <span className="muted">{t("report_unknown", { amount: money.show(sold.unknown, base) })}</span>}
                </section>
              )}
              {data.bills && data.bills.owed.totals.length > 0 && (
                <button type="button" className="panel figure" onClick={() => go("bills", "owed")}>
                  <h2>{t("bills_owed")}</h2>
                  <b>{data.bills.owed.totals.map(({ amount, currency }) => money.show(amount, currency)).join(" + ")}</b>
                  {data.bills.owed.late > 0 && <span className="loss">{t("home_late", { count: data.bills.owed.late })}</span>}
                  {data.bills.owed.soon > 0 && <span className="muted">{t("home_soon", { count: data.bills.owed.soon })}</span>}
                </button>
              )}
            </div>
            {data.bills && data.bills.reminders.length > 0 && (
              <div className="notice"><span>{t("home_reminders", { count: data.bills.reminders.length })}</span><button type="button" className="button" onClick={() => go("bills", "expenses")}>{t("home_reminders_see")}</button></div>
            )}
            {data.expiry && data.expiry.expired + data.expiry.soon > 0 && (
              <div className="notice"><span>{[data.expiry.expired && t("home_expired", { count: data.expiry.expired }), data.expiry.soon && t("home_expiring", { count: data.expiry.soon })].filter(Boolean).join(" · ")}</span><button type="button" className="button" onClick={() => go("expiry")}>{t("home_reminders_see")}</button></div>
            )}
            {data.due && data.due.orders > 0 && <div className="notice"><span>{t("home_orders", { count: data.due.orders })}</span><button type="button" className="button" onClick={() => go("orders", "order")}>{t("home_reminders_see")}</button></div>}
            {data.due && data.due.layaways > 0 && <div className="notice"><span>{t("home_layaways", { count: data.due.layaways })}</span><button type="button" className="button" onClick={() => go("orders", "layaway")}>{t("home_reminders_see")}</button></div>}
            <div className="cash-actions">
              <button type="button" className="button primary" onClick={() => go("sell")}>{t("nav_sell")}</button>
              <button type="button" className="button" onClick={() => go("cash")}>{t(shift ? "cut_start" : "shift_open")}</button>
              <button type="button" className="button" onClick={() => go("sales")}>{t("sales_title")}</button>
              {hasOrders && <button type="button" className="button" onClick={() => go("orders")}>{t("orders")}</button>}
              {uses("bills") && <button type="button" className="button" onClick={() => go("bills")}>{t("bills")}</button>}
              <button type="button" className="button" onClick={() => go("reports")}>{t("reports")}</button>
              {uses("customers") && <button type="button" className="button" onClick={() => go("customers")}>{t("customers")}</button>}
              {uses("promos") && <button type="button" className="button" onClick={() => go("promotions")}>{t("promotions")}</button>}
              {hasExpiry && <button type="button" className="button" onClick={() => go("expiry")}>{t("expiry")}</button>}
              {uses("print") && <button type="button" className="button" onClick={() => go("print")}>{t("print")}</button>}
              {uses("excel") && <button type="button" className="button" onClick={() => go("excel")}>{t("excel")}</button>}
            </div>
            {!shiftForgotten && <p className="muted">{shift ? t("home_shift_open", { number: shift.number, date: dateTime(shift.openedAt) }) : t("shift_none_title")}</p>}
            {hasStock && <section className="panel">
              <h2>{t("home_low")}</h2>
              {!data.lowCount && <p className="muted">{t("home_low_none")}</p>}
              {data.low.map((product) => (
                <div className="detail-row" key={product.id}><span>{product.name}</span><span className={freeStock(product)! > 0 ? undefined : "loss"}>{stockText(freeStock(product)!, product.unit)}</span></div>
              ))}
              {data.lowCount > 0 && <div className="actions"><button type="button" className="button" onClick={() => go("stock")}>{t("home_low_all", { count: data.lowCount })}</button></div>}
            </section>}
          </>
        )}
      </div>
    </div>
  );
}
