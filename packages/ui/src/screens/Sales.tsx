import { useCallback, useEffect, useState } from "react";
import { formatMoney, formatScaled, RATE_DECIMALS, getCurrency } from "@cruzventa/core";
import type { Sale, SaleDetail } from "@cruzventa/db";
import { Modal } from "../components.tsx";
import { useApp } from "../context.tsx";

const PAGE = 50;

/** Finished sales, only to look at. */
export function Sales() {
  const { store, business, language, t, notify } = useApp();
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
                <span><strong>{t("sale_number", { number: sale.number })}</strong><small>{date.format(new Date(sale.createdAt))}</small></span>
                <b>{money(sale.total, sale.baseCurrency, sale)}</b>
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
          <p className="muted">{date.format(new Date(open.createdAt))}</p>
          <div>
            {open.lines.map((line) => (
              <div className="detail-row" key={line.id}>
                <span>{line.presentationName ? `${line.name} · ${line.presentationName}` : line.name}<br /><small className="muted">{quantity(line.quantity)} × {money(line.price, open.baseCurrency, open)}</small></span>
                <span>{money(line.total, open.baseCurrency, open)}</span>
              </div>
            ))}
          </div>
          <div>
            <div className="detail-row strong"><span>{t("total")}</span><span>{money(open.total, open.baseCurrency, open)}</span></div>
            {open.tax > 0 && <div className="detail-row"><span>{t("sale_tax")}</span><span>{money(open.tax, open.baseCurrency, open)}</span></div>}
            {open.payments.map((payment) => (
              <div className="detail-row" key={payment.id}><span>{t(payment.kind === "received" ? "received" : "change")}</span><span>{money(payment.amount, payment.currency, open)}</span></div>
            ))}
            {open.rounding !== 0 && <div className="detail-row"><span>{t("rounding")}</span><span>{money(open.rounding, open.baseCurrency, open)}</span></div>}
            {open.exchangeRate !== null && (
              <div className="detail-row"><span>{t("exchange_rate")}</span>
                <span>{getCurrency(open.baseCurrency).symbol} {formatScaled(open.exchangeRate, RATE_DECIMALS, business.numberFormat, { minDecimals: 2 })}</span></div>
            )}
          </div>
          <div className="actions"><button type="button" className="button primary" onClick={() => setOpen(null)}>{t("close")}</button></div>
        </Modal>
      )}
    </div>
  );
}
