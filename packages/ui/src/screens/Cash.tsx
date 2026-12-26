import { useCallback, useEffect, useState } from "react";
import type { CashMovement, ClosedShift, ShiftReport as Report } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Modal } from "../components.tsx";
import { useApp } from "../context.tsx";
import type { MovementReason } from "@cruzventa/core";
import { ExpenseDialog } from "./BillDialogs.tsx";
import { CashCount } from "./CashCount.tsx";
import { CopyReminder, ForgottenShift } from "./Notices.tsx";
import { ExchangeDialog, MovementDialog, OpenShiftDialog, reasonKey, useMoney } from "./ShiftDialogs.tsx";

const PAGE = 30;

/** The drawer: the open shift, its movements and the counts already finished. */
export function Cash() {
  const { store, business, shift, t, notify, allow, uses } = useApp();
  const { dateTime } = useDates();
  const [data, setData] = useState<{ movements: CashMovement[]; closed: ClosedShift[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<"open" | "in" | "out" | "exchange" | "expense" | null>(null);
  const [counting, setCounting] = useState(false);
  const [report, setReport] = useState<{ report: Report; isNew: boolean } | null>(null);
  const shiftId = shift?.id;

  const load = useCallback(async (limit = PAGE) => {
    try {
      const [movements, closed, total] = await Promise.all([
        shiftId ? store.cash.movements(shiftId) : [], store.cash.listClosed(limit), store.cash.countClosed(),
      ]);
      setData({ movements, closed, total });
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store, shiftId]);
  useEffect(() => void load(), [load]);

  const show = (id: string) => store.cash.report(id).then(
    (found) => found && setReport({ report: found, isNew: false }), (error: unknown) => { console.error(error); notify("error_load", true); });
  const takeOut = (kind: "out" | "exchange") => void allow("cash_out").then((yes) => { if (yes) setDialog(kind); });
  const saved = () => { setDialog(null); void load(); };

  if (counting && shift) {
    return <CashCount shift={shift} onClose={() => setCounting(false)} onDone={(done) => { setCounting(false); setReport({ report: done, isNew: true }); }} />;
  }
  return (
    <div className="page">
      <div className="stack narrow">
        <h1 tabIndex={-1}>{t("nav_cash")}</h1>
        <ForgottenShift />
        <CopyReminder />
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={() => void load()}>{t("retry")}</button></div>}
        {!shift && (
          <section className="panel empty">
            <h2>{t("shift_none_title")}</h2>
            <p className="muted">{t("shift_none_body")}</p>
            <button type="button" className="button primary large" onClick={() => setDialog("open")}>{t("shift_open")}</button>
          </section>
        )}
        {shift && (
          <section className="panel stack">
            <div>
              <h2>{t("shift_number", { number: shift.number })}</h2>
              <span className="muted">{t("shift_since", { date: dateTime(shift.openedAt) })}</span>
            </div>
            <div className="cash-actions">
              <button type="button" className="button" onClick={() => setDialog("in")}>{t("cash_in")}</button>
              <button type="button" className="button" onClick={() => takeOut("out")}>{t("cash_out")}</button>
              {business.secondCurrency && <button type="button" className="button" onClick={() => takeOut("exchange")}>{t("cash_exchange")}</button>}
            </div>
            <button type="button" className="button primary large" onClick={() => setCounting(true)}>{t("cut_start")}</button>
            {data && (
              <div>
                <h3>{t("movements")}</h3>
                <Movements list={data.movements} />
                <p className="field-note">{t("movements_hint")}</p>
              </div>
            )}
          </section>
        )}
        {data && !failed && (
          <section className="stack">
            <h2>{t("cuts")}</h2>
            {!data.closed.length && <p className="muted">{t("cuts_empty")}</p>}
            {data.closed.length > 0 && (
              <div className="panel flush">
                {data.closed.map((closed) => (
                  <button key={closed.id} type="button" className="sale-row" onClick={() => void show(closed.id)}>
                    <span><strong>{t("shift_number", { number: closed.number })}</strong><small>{dateTime(closed.closedAt)}</small></span>
                    <span className="differences">
                      {closed.differences.every(({ amount }) => amount === 0)
                        ? <Difference amount={0} currency={business.baseCurrency} />
                        : closed.differences.filter(({ amount }) => amount !== 0).map(({ amount, currency }) => <Difference key={currency} amount={amount} currency={currency} />)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {data.closed.length < data.total && <button type="button" className="button" onClick={() => void load(data.closed.length + PAGE)}>{t("show_more")}</button>}
          </section>
        )}
      </div>
      {dialog === "open" && <OpenShiftDialog onClose={() => setDialog(null)} onOpened={saved} />}
      {(dialog === "in" || dialog === "out") && <MovementDialog kind={dialog} onClose={() => setDialog(null)} onSaved={saved} onExpense={uses("bills") ? () => setDialog("expense") : undefined} />}
      {dialog === "expense" && <ExpenseDialog fromDrawer onClose={() => setDialog(null)} onSaved={saved} onOtherReason={() => setDialog("out")} />}
      {dialog === "exchange" && <ExchangeDialog onClose={() => setDialog(null)} onSaved={saved} />}
      {report && (
        <Modal wide title={report.isNew ? t("cut_done") : t("shift_number", { number: report.report.number })} onClose={() => setReport(null)}>
          <ShiftReport report={report.report} />
          <div className="actions"><button type="button" className="button primary" onClick={() => setReport(null)}>{t("close")}</button></div>
        </Modal>
      )}
    </div>
  );
}

function Movements({ list }: { list: CashMovement[] }) {
  const { t } = useApp();
  const money = useMoney();
  const { dateTime } = useDates();
  return list.map((movement) => (
    <div className="detail-row" key={movement.id}>
      <span>
        {movement.kind === "opening" ? t("opening_amount") : t(reasonKey(movement.kind, movement.reason as MovementReason))}
        {movement.kind !== "opening" && <><br /><small className="muted">{[movement.by, dateTime(movement.createdAt), movement.note].filter(Boolean).join(" · ")}</small></>}
      </span>
      <span>{movement.kind === "out" ? "−" : movement.kind === "in" ? "+" : ""}{money.show(movement.amount, movement.currency)}</span>
    </div>
  ));
}

function Difference({ amount, currency }: { amount: number; currency: string }) {
  const { t } = useApp();
  const money = useMoney();
  const text = amount === 0 ? t("cut_balanced") : t(amount < 0 ? "cut_missing" : "cut_extra", { amount: money.show(Math.abs(amount), currency) });
  return <b className={amount === 0 ? "good" : "loss"}>{text}</b>;
}

function ShiftReport({ report }: { report: Report }) {
  const { business, t } = useApp();
  const money = useMoney();
  const { dateTime } = useDates();
  const moved = report.movements.filter((movement) => movement.kind !== "opening");
  return (
    <>
      <p className="muted">
        {t("shift_number", { number: report.number })} · {t("cut_period", { from: dateTime(report.openedAt), to: dateTime(report.closedAt) })} · {report.salesCount === 1 ? t("sales_count_one") : t("sales_count", { count: report.salesCount })}
        {report.openedBy && <><br />{t("shift_opened_by", { name: report.openedBy })}</>}
        {report.closedBy && <><br />{t("shift_closed_by", { name: report.closedBy })}</>}
      </p>
      <div className="report">
        {report.currencies.map((row) => (
          <section key={row.currency} aria-label={money.name(row.currency)}>
            <h3>{money.name(row.currency)}</h3>
            {([["opening_amount", row.opening], ["cut_sales", row.sales], ...(row.refunds ? [["cut_refunds", -row.refunds] as const] : []), ...(row.advances ? [["cut_advances", row.advances] as const] : []), ...(row.advancesBack ? [["cut_advances_back", -row.advancesBack] as const] : []), ["cut_in", row.in], ["cut_out", -row.out]] as const).map(([key, amount]) => (
              <div className="detail-row" key={key}><span>{t(key)}</span><span>{money.show(amount, row.currency)}</span></div>
            ))}
            <div className="detail-row total"><span>{t("cut_expected")}</span><span>{money.show(row.expected, row.currency)}</span></div>
            <div className="detail-row"><span>{t("cut_counted")}</span><span>{money.show(row.counted, row.currency)}</span></div>
            <div className="report-difference"><Difference amount={row.counted - row.expected} currency={row.currency} /></div>
          </section>
        ))}
      </div>
      {report.others.length > 0 && (
        <section>
          <h3>{t("cut_others")}</h3>
          {report.others.map(({ method, currency, count, sales, refunds, advances, advancesBack }) => {
            const name = `${t(`method_${method}`)}${currency === business.baseCurrency ? "" : ` ${currency}`}`;
            return (
              <div key={method + currency}>
                {count > 0 && <div className="detail-row"><span>{t("cut_other_count", { name, count })}</span><span>{money.show(sales, currency)}</span></div>}
                {advances > 0 && <div className="detail-row"><span>{t("cut_other_advances", { name })}</span><span>{money.show(advances, currency)}</span></div>}
                {advancesBack > 0 && <div className="detail-row"><span>{t("cut_other_advances_back", { name })}</span><span>{money.show(-advancesBack, currency)}</span></div>}
                {refunds > 0 && <div className="detail-row"><span>{t("cut_other_returned", { name })}</span><span>{money.show(-refunds, currency)}</span></div>}
              </div>
            );
          })}
          <p className="field-note">{t("cut_others_hint")}</p>
        </section>
      )}
      {moved.length > 0 && (
        <div>
          {moved.map((movement) => (
            <div className="detail-row" key={movement.id}>
              <span>{t(reasonKey(movement.kind as "in" | "out", movement.reason as MovementReason))}{(movement.by || movement.note) && <><br /><small className="muted">{[movement.by, movement.note].filter(Boolean).join(" · ")}</small></>}</span>
              <span>{movement.kind === "out" ? "−" : "+"}{money.show(movement.amount, movement.currency)}</span>
            </div>
          ))}
        </div>
      )}
      {report.note && <p>{t("note")}: {report.note}</p>}
    </>
  );
}
