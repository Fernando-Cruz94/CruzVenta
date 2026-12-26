import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  checkOrder, formatScaled, isAdvanceValid, METHODS, mostToReceive, MAX_SALE_NOTE, referenceIssue,
  type Method, type OrderInput, type OrderKind, type Tender,
} from "@cruzventa/core";
import type { Order, OrderDetail, SaleCustomer, SaleDetail } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Modal, Segments, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import { readDay, writeDay } from "../periods.ts";
import { CustomerPicker } from "./CustomerPicker.tsx";
import { Pay } from "./Pay.tsx";
import { soldName } from "./RefundDialog.tsx";
import { SaleDialog } from "./SaleDialog.tsx";
import { OpenShiftDialog, useMoney, useSaveId } from "./ShiftDialogs.tsx";
import { TicketDialog } from "./TicketDialog.tsx";

/** What an order is called and how it is going. */
export function useOrderText() {
  const { t } = useApp();
  const { day } = useDates();
  const today = writeDay(new Date());
  const isLate = (order: Order) => order.state === "open" && order.day !== null && order.day < today;
  return {
    name: ({ kind, number }: Pick<Order, "kind" | "number">) => t(`order_name_${kind}`, { number }),
    isLate,
    /** Until when it is good, or when it has to be delivered. */
    day: (order: Order) => (order.day ? t(`order_${isLate(order) ? "late" : "day"}_${order.kind}`, { date: day(readDay(order.day)!) }) : ""),
  };
}

export function OrderRows({ orders, named, onPick }: { orders: readonly Order[]; named?: boolean; onPick(id: string): void }) {
  const { t } = useApp();
  const money = useMoney();
  const text = useOrderText();
  const { day } = useDates();
  return (
    <div className="panel flush">
      {orders.map((order) => {
        const closed = order.state !== "open";
        const detail = closed ? t(order.state === "done" ? "order_done_at" : "order_cancelled_at", { date: day(new Date(order.closedAt!)) }) : text.day(order);
        return (
          <button key={order.id} type="button" className="sale-row" onClick={() => onPick(order.id)}>
            <span><strong>{text.name(order)}{named && order.customer && ` · ${order.customer.name}`}</strong>
              {detail && <small className={text.isLate(order) || order.state === "cancelled" ? "loss" : undefined}>{detail}</small>}
              {order.ready && !closed && <small className="good">{t("order_ready")}</small>}</span>
            <span className="amounts"><b>{money.show(order.total, order.baseCurrency)}</b>
              {!closed && order.kind !== "quote" && order.paid > 0 && <small>{order.left ? t("order_left_short", { amount: money.show(order.left, order.baseCurrency) }) : t("order_paid_all")}</small>}</span>
          </button>
        );
      })}
    </div>
  );
}

const HINTS = { quote: "order_hint_quote", order: "order_hint_order", layaway: "order_hint_layaway" } as const;
export interface OrderStart {
  kind: OrderKind;
  customer: SaleCustomer | null;
  day: string | null;
  place: string;
  note: string;
}

/** For whom and for when. The products and the prices are already decided. */
export function OrderForm({ title, kinds, start, total, notice, onClose, onSave }: {
  title: string; kinds: readonly OrderKind[]; start: OrderStart; total?: number; notice?: string; onClose(): void; onSave(input: OrderInput): Promise<void>;
}) {
  const { business, t } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const form = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState(start.kind);
  const [customer, setCustomer] = useState(start.customer);
  const [day, setDay] = useState(start.day ?? "");
  const [place, setPlace] = useState(start.place);
  const [note, setNote] = useState(start.note);
  const [checked, setChecked] = useState(false);
  const input: OrderInput = { kind, customerId: customer?.id ?? null, day: day || null, place: kind === "order" ? place : "", note };
  const issues = checked ? checkOrder(input) : {};
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(checkOrder(input)).length) return focusFirstError(form.current);
    void run(() => onSave(input));
  }
  return (
    <Modal title={title} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        {kinds.length > 1 && <Segments<OrderKind> label={t("order_what")} value={kind} onPick={setKind} options={kinds.map((value) => ({ value, label: t(`order_kind_${value}`) }))} />}
        <p className="field-note">{t(HINTS[kind])}</p>
        {total !== undefined && <div className="amount-box"><span>{t("total")}</span><b>{money.show(total, business.baseCurrency)}</b></div>}
        {notice && <p className="notice">{notice}</p>}
        <CustomerPicker customer={customer} required={kind !== "quote"} error={issues.customerId && t(issueKey(issues.customerId))} onPick={setCustomer} />
        <TextField label={t(`order_when_${kind}`)} aside={t("optional")} type="date" value={day} onText={setDay} error={issues.day && t(issueKey(issues.day))} />
        {kind === "order" && <TextField label={t("order_place")} aside={t("optional")} maxLength={200} value={place} onText={setPlace} error={issues.place && t(issueKey(issues.place))} />}
        <TextField label={t("sale_note")} aside={t("optional")} maxLength={MAX_SALE_NOTE} value={note} onText={setNote} note={t("order_note_hint")} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Receives part of the money. Exactly what is given: there is no change here. */
function AdvanceDialog({ order, onClose, onSaved }: { order: OrderDetail; onClose(): void; onSaved(order: OrderDetail): void }) {
  const { store, business, uses, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const id = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [currency, setCurrency] = useState(business.baseCurrency);
  const [text, setText] = useState("");
  const [reference, setReference] = useState("");
  const [checked, setChecked] = useState(false);
  const most = mostToReceive(order.left, business, method, currency) ?? 0;
  const tender: Tender = { method, currency, amount: money.read(text, currency) ?? 0, reference };
  const issue = method === "cash" ? undefined : referenceIssue(method, reference);
  const valid = isAdvanceValid(order.left, business, tender);
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!valid) return focusFirstError(form.current);
    void run(async () => { const saved = await store.orders.receive(id, order.id, tender); notify("saved"); onSaved(saved); });
  }
  return (
    <Modal title={t("advance_receive")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <div className="amount-box"><span>{t("order_left")}</span><b>{money.show(order.left, order.baseCurrency)}</b></div>
        {uses("cards") && <Segments label={t("pay_with")} value={method} onPick={(value) => { setMethod(value); setReference(""); }} options={METHODS.map((value) => ({ value, label: t(`method_${value}`) }))} />}
        {money.currencies.length > 1 && <Segments label={t("pay_in")} value={currency} onPick={(code) => { setCurrency(code); setText(""); }} options={money.currencies.map((value) => ({ value, label: money.name(value) }))} />}
        <TextField label={t("advance_amount")} data-start className="input received" inputMode="decimal" value={text} onText={setText}
          error={checked && !valid && !issue && (tender.amount > most ? t("pay_too_much", { amount: money.show(most, currency) }) : t("issue_amount_required", { example: money.example(currency) }))} />
        <button type="button" className="button" onClick={() => setText(money.write(most, currency))}>{t("advance_all")}</button>
        {method !== "cash" && <TextField label={t("pay_reference")} aside={t("optional")} maxLength={60} value={reference} onText={setReference} note={t("pay_reference_hint")} error={issue && t(issueKey(issue))} />}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "advance_receive")}</button>
        </div>
      </form>
    </Modal>
  );
}

function CancelDialog({ order, onClose, onSaved }: { order: OrderDetail; onClose(): void; onSaved(order: OrderDetail): void }) {
  const { store, t } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const text = useOrderText();
  const [note, setNote] = useState("");
  const live = order.payments.filter((one) => !one.returnedAt);
  return (
    <Modal title={t("order_cancel_title", { name: text.name(order) })} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" noValidate onSubmit={(event) => { event.preventDefault(); void run(async () => onSaved(await store.orders.cancel(order.id, note))); }}>
        {order.kind !== "quote" && <p>{t("order_cancel_body")}</p>}
        {live.length > 0 && (
          <div>
            <h3>{t("order_give_back")}</h3>
            {live.map((one) => <div className="detail-row" key={one.id}><span>{t(`method_${one.method}`)}</span><b>{money.show(one.amount, one.currency)}</b></div>)}
            <p className="field-note">{t("order_give_back_hint")}</p>
          </div>
        )}
        <TextField label={t("reason")} aside={t("optional")} maxLength={MAX_SALE_NOTE} value={note} onText={setNote} />
        <div className="actions">
          <button className="button danger" aria-disabled={saving}>{t(`order_cancel_${order.kind}`)}</button>
          <button type="button" className="button primary" onClick={onClose}>{t("back")}</button>
        </div>
      </form>
    </Modal>
  );
}

type Step = "advance" | "pay" | "edit" | "cancel" | "paper";

/** One quote, order or layaway, with all that can be done with it. */
export function OrderDialog({ id, onClose, onChanged }: { id: string; onClose(): void; onChanged(): void }) {
  const { store, business, shift, go, t, notify, ask, allow } = useApp();
  const { run } = useSaving();
  const money = useMoney();
  const text = useOrderText();
  const { day, dateTime } = useDates();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  /** What waits for a shift to be opened. */
  const [waiting, setWaiting] = useState<(() => void) | null>(null);
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const load = useCallback(() => store.orders.get(id).then(setOrder, (error: unknown) => { console.error(error); notify("error_load", true); }), [store, id, notify]);
  useEffect(() => void load(), [load]);
  if (!order) return null;

  const saved = (next: OrderDetail) => { setOrder(next); setStep(null); onChanged(); };
  const withShift = (next: () => void) => (shift ? next() : setWaiting(() => next));
  const show = (amount: number, code = order.baseCurrency) => money.show(amount, code);
  const quantity = (value: number) => formatScaled(value, 3, business.numberFormat, { minDecimals: 0 });
  const isOpen = order.state === "open";
  const isQuote = order.kind === "quote";
  const byHand = order.discount - order.promoted;

  async function deliver() {
    if (order!.left > 0) return setStep("pay");
    if (!(await ask({ title: t("order_deliver_title"), body: t("order_deliver_body"), yes: t("order_deliver"), no: t("back") }))) return;
    await run(async () => { setSale(await store.orders.deliver(order!.id, null, 0)); notify("order_delivered"); await load(); onChanged(); });
  }
  async function cancel() {
    if (order!.paid > 0 && !(await allow("refund"))) return;
    if (order!.paid > 0) withShift(() => setStep("cancel"));
    else setStep("cancel");
  }
  async function giveBack(paymentId: string, amount: string) {
    if (!(await allow("refund"))) return;
    withShift(() => void ask({ title: t("advance_back_title", { amount }), body: t("advance_back_body"), yes: t("advance_back"), danger: true }).then((yes) => {
      if (yes) void run(async () => saved(await store.orders.giveBack(paymentId, order!.id)));
    }));
  }
  /** Another sale like it, with the prices of today. */
  const sellAgain = () => run(async () => {
    const [{ lines, missing, customer }, open] = await Promise.all([store.orders.linesAgain(order.id), store.sales.listOpen()]);
    if (!lines.length) return notify("order_again_none", true);
    let slot = 1;
    while (open.some((one) => one.slot === slot)) slot++;
    const next = crypto.randomUUID();
    await store.sales.saveOpen({ id: next, slot, lines });
    if (customer) await store.sales.setInfo({ id: next, slot, customer, note: "" });
    await store.setPreference("active_sale", next);
    if (missing) notify("order_again_some");
    go("sell");
  });

  return (
    <>
      <Modal wide title={text.name(order)} onClose={onClose}>
        <p className="muted">{[order.by, dateTime(order.createdAt)].filter(Boolean).join(" · ")}</p>
        {!isOpen && (
          <p className="notice"><span>{t(order.state === "done" ? "order_done_at" : "order_cancelled_at", { date: day(new Date(order.closedAt!)) })}{order.closeNote && ` · ${order.closeNote}`}</span></p>
        )}
        <div>
          {order.customer && <div className="detail-row"><span>{t("customer")}</span><strong>{order.customer.name}</strong></div>}
          {order.customer?.phone && <a href={`tel:${order.customer.phone.replace(/[^\d+]/g, "")}`}>{order.customer.phone}</a>}
          {order.day && <p className={text.isLate(order) ? "loss" : undefined}>{text.day(order)}</p>}
          {order.place && <p className="note-text">{t("order_place")}: {order.place}</p>}
          {order.note && <p className="muted note-text">{t("sale_note")}: {order.note}</p>}
          {order.ready && isOpen && <p className="good">{t("order_ready")}</p>}
        </div>
        <div>
          {order.lines.map((line) => (
            <div className="detail-row" key={line.id}>
              <span>{soldName(line)}<br /><small className="muted">{quantity(line.quantity)} × {line.regularPrice !== null && <><s>{show(line.regularPrice)}</s> </>}{show(line.price)}</small>
                {line.promotion && <small className="promo"><br />{line.promotion.name} −{show(line.promotion.amount)}</small>}</span>
              <span>{show(line.total + line.discount)}</span>
            </div>
          ))}
        </div>
        <div>
          {order.promotion && <div className="detail-row"><span>{order.promotion.name}</span><span>−{show(order.promotion.amount)}</span></div>}
          {byHand > 0 && <div className="detail-row"><span>{t("discount")}</span><span>−{show(byHand)}</span></div>}
          <div className="detail-row strong"><span>{t("total")}</span><span>{show(order.total)}</span></div>
          {order.payments.map((one) => {
            const amount = show(one.amount, one.currency);
            return (
              <div className="list-row" key={one.id}>
                <span>{t("advance")} · {t(`method_${one.method}`)}<br /><small className="muted">{[dateTime(one.createdAt), one.reference].filter(Boolean).join(" · ")}</small>
                  {one.returnedAt && <><br /><small className="loss">{t("advance_returned", { date: day(new Date(one.returnedAt)) })}</small></>}</span>
                <b className={one.returnedAt ? "undone" : undefined}>{amount}</b>
                {isOpen && !one.returnedAt && <button type="button" className="button" aria-label={`${t("advance_back")}: ${amount}`} onClick={() => void giveBack(one.id, amount)}>{t("advance_back")}</button>}
              </div>
            );
          })}
          {isOpen && !isQuote && <div className="detail-row strong"><span>{t(order.left ? "order_left" : "order_paid_all")}</span><span>{order.left > 0 && show(order.left)}</span></div>}
        </div>
        {isOpen && (
          <div className="cash-actions">
            <button type="button" className="button primary" onClick={() => withShift(() => void deliver())}>{t(isQuote ? "charge" : order.left ? "order_deliver_pay" : "order_deliver")}</button>
            {!isQuote && order.left > 0 && <button type="button" className="button" onClick={() => withShift(() => setStep("advance"))}>{t("advance_receive")}</button>}
            {order.kind === "order" && <button type="button" className="button" onClick={() => void run(async () => saved(await store.orders.setReady(order.id, !order.ready)))}>{t(order.ready ? "order_not_ready" : "order_mark_ready")}</button>}
            <button type="button" className="button" onClick={() => setStep("edit")}>{t(isQuote ? "order_convert" : "order_edit")}</button>
          </div>
        )}
        <div className="actions">
          {isOpen && <button type="button" className="button danger" onClick={() => void cancel()}>{t(`order_cancel_${order.kind}`)}</button>}
          {(!isOpen || isQuote) && <button type="button" className="button" onClick={() => void sellAgain()}>{t("order_again")}</button>}
          {order.state === "done" && <button type="button" className="button" onClick={() => void store.sales.get(order.id).then(setSale, console.error)}>{t("order_sale", { number: order.saleNumber! })}</button>}
          {isOpen && <button type="button" className="button" onClick={() => setStep("paper")}>{t("order_share")}</button>}
          <button type="button" className={isOpen ? "button" : "button primary"} onClick={onClose}>{t("close")}</button>
        </div>
      </Modal>
      {waiting && <OpenShiftDialog intro={t("shift_open_first")} onClose={() => setWaiting(null)} onOpened={() => { const next = waiting; setWaiting(null); next(); }} />}
      {step === "advance" && <AdvanceDialog order={order} onClose={() => setStep(null)} onSaved={saved} />}
      {step === "cancel" && <CancelDialog order={order} onClose={() => setStep(null)} onSaved={saved} />}
      {step === "paper" && <TicketDialog order={order} onClose={() => setStep(null)} />}
      {step === "edit" && (
        <OrderForm title={t(isQuote ? "order_convert" : "order_edit")} kinds={isQuote ? ["order", "layaway"] : [order.kind]} start={{ ...order, kind: isQuote ? "order" : order.kind, day: isQuote ? null : order.day }}
          onClose={() => setStep(null)} onSave={async (input) => { const next = await store.orders.change(order.id, input); notify("saved"); saved(next); }} />
      )}
      {step === "pay" && (
        <Pay total={order.left} nextLabel="close" onClose={() => setStep(null)} onChanged={() => { setStep(null); void load(); onChanged(); }}
          onCharge={(payment) => store.orders.deliver(order.id, payment, order.left)} onNext={() => { setStep(null); void load(); onChanged(); }} />
      )}
      {sale && <SaleDialog sale={sale} onSale={setSale} onClose={() => setSale(null)} onChanged={onChanged} />}
    </>
  );
}
