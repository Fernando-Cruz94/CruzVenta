import { useCallback, useEffect, useState } from "react";
import { formatMoney, formatScaled, RATE_DECIMALS, getCurrency } from "@cruzventa/core";
import { itemsLeft, type Sale, type SaleDetail } from "@cruzventa/db";
import { Modal } from "../components.tsx";
import { useApp } from "../context.tsx";
import { RefundDialog, soldName } from "./RefundDialog.tsx";
import { TicketDialog } from "./TicketDialog.tsx";

const PAGE = 50;

/** Finished sales. They never change: cancelling or returning adds something new. */
export function Sales() {
  const { store, business, language, shift, t, notify, allow } = useApp();
  const [list, setList] = useState<{ items: Sale[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<SaleDetail | null>(null);

  const [ticket, setTicket] = useState(false);
  const [refund, setRefund] = useState<"cancel" | "return" | null>(null);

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
  async function startRefund(kind: "cancel" | "return") {
    if (!shift) return notify("shift_missing", true);
    if (await allow("refund")) setRefund(kind);
  }
  const reload = () => void load(Math.max(PAGE, list?.items.length ?? 0));
  const money = (amount: number, code: string, sale: Sale) =>
    formatMoney(amount, code, business.numberFormat, code === sale.baseCurrency ? sale.secondCurrency : sale.baseCurrency);
  const date = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });
  const quantity = (value: number) => formatScaled(value, 3, business.numberFormat, { minDecimals: 0 });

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
          <div className="panel flush">
            {list.items.map((sale) => (
              <button key={sale.id} type="button" className="sale-row" onClick={() => void show(sale.id)}>
                <span><strong>{t("sale_number", { number: sale.number })}</strong><small>{date.format(new Date(sale.createdAt))}</small>
                  {(sale.cancelled || sale.refunded > 0) && <small className="loss">{sale.cancelled ? t("sale_is_cancelled") : t("sale_returned", { amount: money(sale.refunded, sale.baseCurrency, sale) })}</small>}</span>
                <b className={sale.cancelled ? "undone" : undefined}>{money(sale.total, sale.baseCurrency, sale)}</b>
              </button>
            ))}
          </div>
        )}
        {!failed && list && list.items.length < list.total && (
          <button type="button" className="button" onClick={() => void load(list.items.length + PAGE)}>{t("show_more")}</button>
        )}
      </div>
      {open && (
        <Modal title={t("sale_number", { number: open.number })} onClose={() => setOpen(null)}>
          <p className="muted">{[open.by, date.format(new Date(open.createdAt))].filter(Boolean).join(" · ")}</p>
          {open.cancelled && <p className="notice">{t("sale_is_cancelled")}</p>}
          <div>
            {open.lines.map((line) => (
              <div className="detail-row" key={line.id}>
                <span>{soldName(line)}<br /><small className="muted">{quantity(line.quantity)} × {money(line.price, open.baseCurrency, open)}</small>
                  {line.returned > 0 && !open.cancelled && <><br /><small className="loss">{t("line_returned", { amount: quantity(line.returned) })}</small></>}</span>
                <span>{money(line.total + line.discount, open.baseCurrency, open)}</span>
              </div>
            ))}
          </div>
          <div>
            {open.discount > 0 && <div className="detail-row"><span>{t("discount")}</span><span>−{money(open.discount, open.baseCurrency, open)}</span></div>}
            <div className="detail-row strong"><span>{t("total")}</span><span>{money(open.total, open.baseCurrency, open)}</span></div>
            {open.tax > 0 && <div className="detail-row"><span>{t("sale_tax")}</span><span>{money(open.tax, open.baseCurrency, open)}</span></div>}
            {open.payments.map((payment) => (
              <div className="detail-row" key={payment.id}><span>{t(payment.kind === "change" ? "change" : payment.method === "cash" ? "received" : `method_${payment.method}`)}
                {payment.reference && <><br /><small className="muted">{t("pay_reference")}: {payment.reference}</small></>}</span><span>{money(payment.amount, payment.currency, open)}</span></div>
            ))}
            {open.rounding !== 0 && <div className="detail-row"><span>{t("rounding")}</span><span>{money(open.rounding, open.baseCurrency, open)}</span></div>}
            {open.exchangeRate !== null && (
              <div className="detail-row"><span>{t("exchange_rate")}</span>
                <span>{getCurrency(open.baseCurrency).symbol} {formatScaled(open.exchangeRate, RATE_DECIMALS, business.numberFormat, { minDecimals: 2 })}</span></div>
            )}
          </div>
          {open.refunds.length > 0 && (
            <div>
              <h3>{t("refunds")}</h3>
              {open.refunds.map((one) => (
                <div className="detail-row" key={one.id}>
                  <span>{t(one.kind === "cancel" ? "activity_cancel" : "activity_return")} · {t(`refund_${one.reason}`)}<br />
                    <small className="muted">{[one.by, date.format(new Date(one.createdAt)), one.note].filter(Boolean).join(" · ")}</small></span>
                  <span className="amounts">{(one.amount > 0 || !one.back) && <span>−{money(one.amount, one.currency, open)}</span>}
                    {one.back && <span>{t(`method_${one.back.method}`)}: −{money(one.back.amount, one.back.currency, open)}</span>}</span>
                </div>
              ))}
            </div>
          )}
          <div className="actions">
            {itemsLeft(open).length > 0 && (
              <>
                <button type="button" className="button danger" onClick={() => void startRefund("cancel")}>{t("sale_cancel")}</button>
                <button type="button" className="button" onClick={() => void startRefund("return")}>{t("return_start")}</button>
              </>
            )}
            <button type="button" className="button" onClick={() => setTicket(true)}>{t("ticket_see")}</button>
            <button type="button" className="button primary" onClick={() => setOpen(null)}>{t("close")}</button>
          </div>
        </Modal>
      )}
      {open && ticket && <TicketDialog sale={open} onClose={() => setTicket(false)} />}
      {open && refund && (
        <RefundDialog sale={open} kind={refund} onClose={() => setRefund(null)}
          onSaved={(saved) => { setRefund(null); setOpen(saved); reload(); }} onChanged={() => { setRefund(null); void show(open.id); reload(); }} />
      )}
    </div>
  );
}
