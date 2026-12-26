import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { isPointsRuleValid, MAX_POINTS, pointsOff, pointsReturn, formatScaled, type Customer } from "@cruzventa/core";
import type { PointMovement } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Modal, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, useSaving } from "../form.ts";
import { useMoney, useSaveId } from "./ShiftDialogs.tsx";

const PAGE = 20;
/** Null when it is not a whole number. */
const readPoints = (text: string): number | null => (/^\d{1,8}$/.test(text.trim()) ? Number(text) : null);

/** Whether the shop gives points, for how much and what they are worth. */
export function PointsRuleDialog({ onClose }: { onClose(): void }) {
  const { store, business, setBusiness, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const form = useRef<HTMLFormElement>(null);
  const base = business.baseCurrency;
  const [texts, setTexts] = useState({ per: business.points ? money.write(business.points.per, base) : "", value: business.points ? money.write(business.points.value, base) : "" });
  const [checked, setChecked] = useState(false);
  const rule = { per: money.read(texts.per, base) ?? 0, value: money.read(texts.value, base) ?? 0 };
  const valid = isPointsRuleValid(rule);
  const save = (next: typeof rule | null) => run(async () => { setBusiness(await store.points.setRule(next)); notify("saved"); onClose(); });
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!valid) return focusFirstError(form.current);
    void save(rule);
  }
  return (
    <Modal title={t("points")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <p>{t("points_intro")}</p>
        <TextField label={t("points_per")} data-start inputMode="decimal" value={texts.per} onText={(per) => setTexts({ ...texts, per })} error={checked && rule.per <= 0 && t("issue_amount_required", { example: money.example(base) })} />
        <TextField label={t("points_value")} inputMode="decimal" value={texts.value} onText={(value) => setTexts({ ...texts, value })}
          error={checked && (rule.value <= 0 ? t("issue_amount_required", { example: money.example(base) }) : rule.per > 0 && !valid && t("points_too_much"))} />
        {valid && <p className="notice">{t("points_result", { bought: money.show(rule.per * 10, base), points: 10, worth: money.show(rule.value * 10, base), percent: formatScaled(pointsReturn(rule), 2, business.numberFormat, { minDecimals: 0 }) })}</p>}
        <div className="actions">
          {business.points && <button type="button" className="button danger" onClick={() => void save(null)}>{t("points_stop")}</button>}
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t("save")}</button>
        </div>
      </form>
    </Modal>
  );
}

/** What a customer has, where it came from, and the way to correct it. */
export function PointsDialog({ customer, onClose, onChanged }: { customer: Pick<Customer, "id" | "name">; onClose(): void; onChanged(): void }) {
  const { store, t, notify, allow } = useApp();
  const { dateTime } = useDates();
  const [limit, setLimit] = useState(PAGE);
  const [data, setData] = useState<{ balance: number; rows: PointMovement[] } | null>(null);
  const [fixing, setFixing] = useState(false);
  const load = useCallback(() => Promise.all([store.points.balance(customer.id), store.points.history(customer.id, limit + 1)]).then(
    ([balance, rows]) => setData({ balance, rows }), (error: unknown) => { console.error(error); notify("error_load", true); }), [store, customer.id, limit, notify]);
  useEffect(() => void load(), [load]);
  return (
    <Modal wide title={`${t("points")} · ${customer.name}`} onClose={onClose}>
      {data && (
        <>
          <div className="amount-box"><span>{t("points_has")}</span><b>{data.balance}</b></div>
          {!data.rows.length && <p className="muted">{t("points_empty")}</p>}
          <div>
            {data.rows.slice(0, limit).map((one) => (
              <div className="detail-row" key={one.id}>
                <span>{t(`points_${one.kind}`)}{one.saleNumber !== null && ` · ${t("sale_number", { number: one.saleNumber })}`}<br /><small className="muted">{[dateTime(one.createdAt), one.note].filter(Boolean).join(" · ")}</small></span>
                <b className={one.points < 0 ? "loss" : "good"}>{one.points > 0 && "+"}{one.points}</b>
              </div>
            ))}
          </div>
          {data.rows.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
        </>
      )}
      <div className="actions">
        <button type="button" className="button" onClick={() => void allow("promotions").then((yes) => { if (yes) setFixing(true); })}>{t("points_fix")}</button>
        <button type="button" className="button primary" onClick={onClose}>{t("close")}</button>
      </div>
      {fixing && data && <FixDialog customerId={customer.id} balance={data.balance} onClose={() => setFixing(false)} onSaved={() => { setFixing(false); onChanged(); void load(); }} />}
    </Modal>
  );
}

function FixDialog({ customerId, balance, onClose, onSaved }: { customerId: string; balance: number; onClose(): void; onSaved(): void }) {
  const { store, t, notify } = useApp();
  const { saving, run } = useSaving();
  const id = useSaveId();
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState(String(Math.max(0, balance)));
  const [note, setNote] = useState("");
  const [checked, setChecked] = useState(false);
  const points = readPoints(text);
  const valid = points !== null && points <= MAX_POINTS;
  return (
    <Modal title={t("points_fix")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" noValidate ref={form} onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (!valid) return focusFirstError(form.current);
        void run(async () => { await store.points.adjust(id, customerId, points, note); notify("saved"); onSaved(); });
      }}>
        <TextField label={t("points_now")} data-start inputMode="numeric" value={text} onText={setText} note={t("points_now_hint")} error={checked && !valid && t("points_whole")} />
        <TextField label={t("note")} aside={t("optional")} maxLength={200} value={note} onText={setNote} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t("save")}</button>
        </div>
      </form>
    </Modal>
  );
}

/** How many points the customer pays with. It starts with all that fit. */
export function UsePointsDialog({ balance, total, onClose, onSave }: { balance: number; total: number; onClose(): void; onSave(points: number): Promise<void> }) {
  const { business, t } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const form = useRef<HTMLFormElement>(null);
  const most = pointsOff(balance, total, business.points).points;
  const [text, setText] = useState(String(most));
  const [checked, setChecked] = useState(false);
  const points = readPoints(text);
  const valid = points !== null && points > 0 && points <= most;
  const off = valid ? pointsOff(points, total, business.points).off : 0;
  return (
    <Modal title={t("points_use")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" noValidate ref={form} onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (!valid) return focusFirstError(form.current);
        void run(() => onSave(points));
      }}>
        <TextField label={t("points_how_many")} data-start inputMode="numeric" value={text} onText={setText} note={t("points_most", { balance, most })} error={checked && !valid && t("points_most", { balance, most })} />
        <div className="amount-box change-box" aria-live="polite"><span>{t("discount_total")}</span><b>{money.show(total - off, business.baseCurrency)}</b></div>
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t("points_use")}</button>
        </div>
      </form>
    </Modal>
  );
}
