import { useEffect, useMemo, useState } from "react";
import type { Category } from "@cruzventa/core";
import { realProfit, type SalesReport, type Sold } from "@cruzventa/db";
import { Icon, Segments, SelectField, TextField } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { PERIODS, periodMarks, writeDay, type Period } from "../periods.ts";
import { useQuantity } from "../quantity.ts";
import { CostsOnly, HomeTitle, useExpenseNames } from "./BillParts.tsx";
import { useMoney } from "./ShiftDialogs.tsx";

const PAGE = 30;
type View = "part" | "product" | "category" | "method" | "person" | "customer" | "expense";
interface Row {
  key: string;
  name: string;
  detail?: string;
  total: number;
  /** Left out where it makes no sense. */
  profit?: number | null;
}

export function Reports() {
  const { t, go } = useApp();
  useBack(true, () => go("home"));
  return (
    <CostsOnly title={t("reports")} message={t("reports_owner")}>
      <div className="page">
        <div className="stack narrow">
          <HomeTitle title={t("reports")} onBack={() => go("home")} />
          <Report />
        </div>
      </div>
    </CostsOnly>
  );
}

function Report() {
  const { store, business, language, t } = useApp();
  const money = useMoney();
  const quantity = useQuantity();
  const expenses = useExpenseNames();
  const [period, setPeriod] = useState<Period>("today");
  const [from, setFrom] = useState(() => writeDay(new Date()));
  const [to, setTo] = useState(() => writeDay(new Date()));
  const [picked, setPicked] = useState<string | null>(null);
  const [view, setView] = useState<View>("product");
  const [limit, setLimit] = useState(PAGE);
  const [found, setFound] = useState<{ report: SalesReport; marks: string[]; by: "day" | "month"; currency: string } | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const range = useMemo(() => periodMarks(period, new Date(), from, to), [period, from, to]);
  const currency = picked ?? business.baseCurrency;

  useEffect(() => {
    if (!range) return;
    let current = true;
    Promise.all([store.reports.sales({ marks: range.marks, currency }), store.listCategories()]).then(([report, list]) => {
      if (!current) return;
      setFound({ report, ...range, currency });
      setCategories(list);
      setFailed(false);
    }, (error: unknown) => { console.error(error); if (current) setFailed(true); });
    return () => { current = false; };
  }, [store, range, currency, attempt]);

  const show = (amount: number) => money.show(amount, found?.currency ?? currency);
  const report = found?.report;
  const days = new Intl.DateTimeFormat(language, found?.by === "month" ? { month: "long", year: "numeric" } : { weekday: "short", day: "numeric", month: "short" });
  const hasParts = (report?.parts.length ?? 0) > 1;
  const people = report?.people.some((one) => one.name !== null) ?? false;
  const views: Array<{ value: View; label: string }> = [
    { value: "product", label: t("report_by_product") }, { value: "category", label: t("report_by_category") },
    ...(hasParts ? [{ value: "part" as const, label: t(found?.by === "month" ? "report_by_month" : "report_by_day") }] : []),
    { value: "method", label: t("report_by_method") }, ...(people ? [{ value: "person" as const, label: t("report_by_person") }] : []),
    ...(report?.customers.some((one) => one.id !== null) ? [{ value: "customer" as const, label: t("customer") }] : []),
    ...(report?.expenses.length ? [{ value: "expense" as const, label: t("report_by_expense") }] : []),
  ];
  const shown = views.some((one) => one.value === view) ? view : "product";
  const sold = ({ total, profit }: Sold) => ({ total, profit });

  function rowsOf({ parts, products, categories: groups, methods, people: persons, customers, rounding, expenses: spent }: SalesReport, marks: string[]): Row[] {
    if (shown === "part") return parts.map((part, n) => ({ key: marks[n]!, name: days.format(new Date(marks[n]!)), ...sold(part) }));
    if (shown === "category") return groups.map((one) => ({ key: one.id ?? "", name: categories.find((category) => category.id === one.id)?.name ?? t("category_none"), ...sold(one) }));
    if (shown === "method") {
      return [...methods.map((one) => ({ key: one.method, name: t(`method_${one.method}`), total: one.amount })), ...(rounding ? [{ key: "rounding", name: t("report_rounding"), total: -rounding }] : [])];
    }
    if (shown === "expense") return spent.map((one) => ({ key: one.category, name: expenses.name(one.category), total: one.amount }));
    if (shown === "person") return persons.map((one, n) => ({ key: String(n), name: one.name ?? t("report_no_person"), ...sold(one) }));
    if (shown === "customer") return customers.map((one) => ({ key: one.id ?? "", name: one.name ?? t("customer_none"), ...sold(one) }));
    return products.map((one) => ({ key: one.id ?? "", name: one.name ?? t("free_price"), detail: one.id ? quantity.show(one.quantity, one.unit) : undefined, ...sold(one) }));
  }
  const rows = found ? rowsOf(found.report, found.marks) : [];
  const most = Math.max(1, ...rows.map((row) => row.total));
  const nothing = report && !report.count && !report.refunded && !report.expenses.length && !report.waste && !report.house && !report.lossesUnknown;
  const real = report ? realProfit(report) : null;
  const spent = report?.expenses.reduce((sum, one) => sum + one.amount, 0) ?? 0;

  return (
    <>
      <Segments label={t("period")} value={period} onPick={(next) => { setPeriod(next); setLimit(PAGE); }} options={PERIODS.map((value) => ({ value, label: t(`period_${value}`) }))} />
      {period === "custom" && (
        <div className="pair">
          <TextField label={t("period_from")} type="date" value={from} onText={setFrom} error={!range && t("period_wrong")} />
          <TextField label={t("period_to")} type="date" value={to} onText={setTo} />
        </div>
      )}
      {report && (picked !== null || report.currencies.some((code) => code !== business.baseCurrency)) && (
        <SelectField label={t("report_currency")} value={currency} onText={setPicked}
          options={[...new Set([business.baseCurrency, currency, ...report.currencies])].map((value) => ({ value, label: money.name(value) }))} />
      )}
      {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => setAttempt(attempt + 1)}>{t("retry")}</button></div>}
      {!failed && !found && range && <div className="empty muted">{t("loading_short")}</div>}
      {!failed && range && nothing && <div className="empty"><p>{t("reports_empty")}</p></div>}
      {!failed && range && report && !nothing && (
        <>
          <div className="figures">
            <section className="panel figure"><h2>{t("report_sold")}</h2><b>{show(report.total)}</b></section>
            <section className="panel figure"><h2>{t("report_real")}</h2><b className={(real ?? 0) < 0 ? "loss" : undefined}>{real === null ? "—" : show(real)}</b></section>
          </div>
          {report.unknown !== 0 && <div className="notice"><span>{t("report_unknown", { amount: show(report.unknown) })}</span></div>}
          {report.lossesUnknown > 0 && <div className="notice"><span>{t("report_losses_unknown", { count: report.lossesUnknown })}</span></div>}
          <section className="panel">
            <h2>{t("report_real_how")}</h2>
            {([["report_profit_sales", report.profit ?? (report.unknown ? null : 0)], ["report_expenses", -spent], ["stock_waste", -report.waste], ["stock_house", -report.house]] as const).map(([key, amount]) => (
              <div className="detail-row" key={key}><span>{t(key)}</span><span>{amount === null ? "—" : show(amount || 0)}</span></div>
            ))}
            <div className="detail-row strong"><span>{t("report_real")}</span><span className={(real ?? 0) < 0 ? "loss" : undefined}>{real === null ? "—" : show(real)}</span></div>
          </section>
          <section className="panel">
            {([["report_count", String(report.count)], ...(report.cancelled ? [["report_cancelled", String(report.cancelled)]] : []),
              ...(report.refunded ? [["report_charged", show(report.charged)], ["refunds", show(-report.refunded)]] : []),
              ...(report.tax ? [["report_tax", show(report.tax)]] : [])] as Array<["report_count", string]>).map(([key, value]) => (
              <div className="detail-row" key={key}><span>{t(key)}</span><span>{value}</span></div>
            ))}
          </section>
          <Segments label={t("report_by")} value={shown} onPick={(next) => { setView(next); setLimit(PAGE); }} options={views} />
          <section className="panel flush">
            {rows.slice(0, limit).map((row) => (
              <div className="report-row" key={row.key}>
                <span>{row.name}{row.detail && <small className="muted"> · {row.detail}</small>}</span>
                <b>{show(row.total)}</b>
                <progress aria-hidden="true" max={most} value={Math.max(0, row.total)} />
                {row.profit !== undefined && <small className={(row.profit ?? 0) < 0 ? "loss" : "muted"}>{t("report_profit")}: {row.profit === null ? "—" : show(row.profit)}</small>}
              </div>
            ))}
          </section>
          {rows.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}><Icon name="plus" />{t("show_more")}</button>}
          <p className="field-note">{t("report_profit_hint")}</p>
        </>
      )}
    </>
  );
}
