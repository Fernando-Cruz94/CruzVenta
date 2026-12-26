import { useState } from "react";
import { formatMoney, formatScaled, getCurrency, RATE_DECIMALS } from "@cruzventa/core";
import { itemsLeft, type Sale, type SaleDetail } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Modal } from "../components.tsx";
import { useApp } from "../context.tsx";
import { RefundDialog, soldName } from "./RefundDialog.tsx";
import { TicketDialog } from "./TicketDialog.tsx";

/** In the currencies of that sale, which may not be the ones of today. */
function useSaleMoney() {
  const { business } = useApp();
  return (amount: number, code: string, sale: Sale) => formatMoney(amount, code, business.numberFormat, code === sale.baseCurrency ? sale.secondCurrency : sale.baseCurrency);
}

/** A list of finished sales. `named` says who bought each one. */
export function SaleRows({ sales, named, onPick }: { sales: readonly Sale[]; named?: boolean; onPick(id: string): void }) {
  const { t } = useApp();
  const money = useSaleMoney();
  const { dateTime } = useDates();
  return (
    <div className="panel flush">
      {sales.map((sale) => (
        <button key={sale.id} type="button" className="sale-row" onClick={() => onPick(sale.id)}>
          <span><strong>{t("sale_number", { number: sale.number })}{named && sale.customer && ` · ${sale.customer.name}`}</strong><small>{dateTime(sale.createdAt)}</small>
            {(sale.cancelled || sale.refunded > 0) && <small className="loss">{sale.cancelled ? t("sale_is_cancelled") : t("sale_returned", { amount: money(sale.refunded, sale.baseCurrency, sale) })}</small>}</span>
          <b className={sale.cancelled ? "undone" : undefined}>{money(sale.total, sale.baseCurrency, sale)}</b>
        </button>
      ))}
    </div>
  );
}

/** A finished sale, with its ticket and the way to cancel or return it. */
export function SaleDialog({ sale, onSale, onClose, onChanged }: { sale: SaleDetail; onSale(sale: SaleDetail): void; onClose(): void; onChanged(): void }) {
  const { store, business, shift, t, notify, allow } = useApp();
  const money = useSaleMoney();
  const { dateTime } = useDates();
  const [ticket, setTicket] = useState(false);
  const [refund, setRefund] = useState<"cancel" | "return" | null>(null);
  async function startRefund(kind: "cancel" | "return") {
    if (!shift) return notify("shift_missing", true);
    if (await allow("refund")) setRefund(kind);
  }
  const reload = () => store.sales.get(sale.id).then((found) => { if (found) onSale(found); }, (error: unknown) => { console.error(error); notify("error_load", true); });
  const quantity = (value: number) => formatScaled(value, 3, business.numberFormat, { minDecimals: 0 });
  return (
    <Modal title={t("sale_number", { number: sale.number })} onClose={onClose}>
      <p className="muted">{[sale.by, dateTime(sale.createdAt)].filter(Boolean).join(" · ")}</p>
      {sale.cancelled && <p className="notice">{t("sale_is_cancelled")}</p>}
      {(sale.customer || sale.note || sale.priceList) && (
        <div>
          {sale.customer && <div className="detail-row"><span>{t("customer")}</span><strong>{sale.customer.name}</strong></div>}
          {sale.priceList && <div className="detail-row"><span>{t("list_one")}</span><strong>{sale.priceList}</strong></div>}
          {sale.note && <p className="muted note-text">{t("sale_note")}: {sale.note}</p>}
        </div>
      )}
      <div>
        {sale.lines.map((line) => (
          <div className="detail-row" key={line.id}>
            <span>{soldName(line)}<br /><small className="muted">{quantity(line.quantity)} × {line.regularPrice !== null && <><s>{money(line.regularPrice, sale.baseCurrency, sale)}</s> </>}{money(line.price, sale.baseCurrency, sale)}</small>
              {sale.promotions.filter((one) => one.lineId === line.id).map((one) => <small className="promo" key={one.name}><br />{one.name} −{money(one.amount, sale.baseCurrency, sale)}</small>)}
              {line.parts.length > 0 && <><br /><small className="muted">{line.parts.map((part) => `${quantity(part.quantity)} × ${part.name}`).join(" + ")}</small></>}
              {line.returned > 0 && !sale.cancelled && <><br /><small className="loss">{t("line_returned", { amount: quantity(line.returned) })}</small></>}</span>
            <span>{money(line.total + line.discount, sale.baseCurrency, sale)}</span>
          </div>
        ))}
      </div>
      <div>
        {sale.promotions.filter((one) => one.lineId === null).map((one) => <div className="detail-row" key={one.name}><span>{one.name}</span><span>−{money(one.amount, sale.baseCurrency, sale)}</span></div>)}
        {sale.discount > sale.promoted + sale.pointsOff && <div className="detail-row"><span>{t("discount")}</span><span>−{money(sale.discount - sale.promoted - sale.pointsOff, sale.baseCurrency, sale)}</span></div>}
        {sale.points > 0 && <div className="detail-row"><span>{t("points_used", { points: sale.points })}</span><span>−{money(sale.pointsOff, sale.baseCurrency, sale)}</span></div>}
        <div className="detail-row strong"><span>{t("total")}</span><span>{money(sale.total, sale.baseCurrency, sale)}</span></div>
        {sale.tax > 0 && <div className="detail-row"><span>{t("sale_tax")}</span><span>{money(sale.tax, sale.baseCurrency, sale)}</span></div>}
        {sale.payments.map((payment) => (
          <div className="detail-row" key={payment.id}><span>{payment.advance && `${t("advance")} · `}{t(payment.advance ? `method_${payment.method}` : payment.kind === "change" ? "change" : payment.method === "cash" ? "received" : `method_${payment.method}`)}
            {payment.reference && <><br /><small className="muted">{t("pay_reference")}: {payment.reference}</small></>}</span><span>{money(payment.amount, payment.currency, sale)}</span></div>
        ))}
        {sale.earned > 0 && <div className="detail-row"><span>{t("points_earned")}</span><span>{sale.earned}</span></div>}
        {sale.rounding !== 0 && <div className="detail-row"><span>{t("rounding")}</span><span>{money(sale.rounding, sale.baseCurrency, sale)}</span></div>}
        {sale.exchangeRate !== null && (
          <div className="detail-row"><span>{t("exchange_rate")}</span>
            <span>{getCurrency(sale.baseCurrency).symbol} {formatScaled(sale.exchangeRate, RATE_DECIMALS, business.numberFormat, { minDecimals: 2 })}</span></div>
        )}
      </div>
      {sale.refunds.length > 0 && (
        <div>
          <h3>{t("refunds")}</h3>
          {sale.refunds.map((one) => (
            <div className="detail-row" key={one.id}>
              <span>{t(one.kind === "cancel" ? "activity_cancel" : "activity_return")} · {t(`refund_${one.reason}`)}<br />
                <small className="muted">{[one.by, dateTime(one.createdAt), one.note].filter(Boolean).join(" · ")}</small></span>
              <span className="amounts">{(one.amount > 0 || !one.back) && <span>−{money(one.amount, one.currency, sale)}</span>}
                {one.back && <span>{t(`method_${one.back.method}`)}: −{money(one.back.amount, one.back.currency, sale)}</span>}</span>
            </div>
          ))}
        </div>
      )}
      <div className="actions">
        {itemsLeft(sale).length > 0 && (
          <>
            <button type="button" className="button danger" onClick={() => void startRefund("cancel")}>{t("sale_cancel")}</button>
            <button type="button" className="button" onClick={() => void startRefund("return")}>{t("return_start")}</button>
          </>
        )}
        <button type="button" className="button" onClick={() => setTicket(true)}>{t("ticket_see")}</button>
        <button type="button" className="button primary" onClick={onClose}>{t("close")}</button>
      </div>
      {ticket && <TicketDialog sale={sale} onClose={() => setTicket(false)} />}
      {refund && (
        <RefundDialog sale={sale} kind={refund} onClose={() => setRefund(null)}
          onSaved={(saved) => { setRefund(null); onSale(saved); onChanged(); }} onChanged={() => { setRefund(null); void reload(); onChanged(); }} />
      )}
    </Modal>
  );
}
