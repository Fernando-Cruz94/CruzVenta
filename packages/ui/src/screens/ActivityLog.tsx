import { useEffect, useState } from "react";
import { formatScaled, getCurrency, RATE_DECIMALS, type Unit, type User } from "@cruzventa/core";
import type { Activity, ExportKind } from "@cruzventa/db";
import { useDates } from "../backup.ts";
import { Modal, Segments, SelectField } from "../components.tsx";
import { useApp } from "../context.tsx";
import type { MessageKey } from "../i18n/index.ts";
import { useQuantity } from "../quantity.ts";
import { useMoney } from "./ShiftDialogs.tsx";

const PAGE = 40;

/** What was done, in one line. */
function useActivityText() {
  const { business, t } = useApp();
  const money = useMoney();
  const quantity = useQuantity();
  return ({ kind, detail, number }: Activity): string => {
    const { name, amount, from, to, currency, created = 0, changed = 0, what } = detail;
    const show = (value: number | undefined) => (value === undefined || !currency ? "" : money.show(value, currency));
    if (kind === "rate_changed") {
      const rate = (value: number) => `${getCurrency(business.baseCurrency).symbol} ${formatScaled(value, RATE_DECIMALS, business.numberFormat, { minDecimals: 2 })}`;
      return `${t("activity_rate_changed")}: ${from ? `${rate(from)} → ` : ""}${rate(to!)}`;
    }
    const parts = kind === "product_price" ? [name, `${show(from)} → ${show(to)}`]
      : kind === "stock" ? [name, t(`move_${detail.move}` as MessageKey), detail.move === "adjust" || detail.move === "initial"
        ? t("activity_left", { amount: quantity.show(detail.quantity!, detail.unit as Unit) }) : quantity.show(detail.quantity!, detail.unit as Unit)]
        : kind === "import" ? [t("activity_import_detail", { created, changed })] : kind === "export" ? [t(`export_${what as ExportKind}`)]
          : kind === "points_changed" ? [name, `${detail.quantity! > 0 ? "+" : ""}${detail.quantity}`]
          : [number !== null && (kind.startsWith("shift") ? t("shift_number", { number }) : kind.startsWith("order") ? t("order_number", { number }) : t("sale_number", { number })), name, show(amount)];
    return [t(`activity_${kind}`), ...parts].filter(Boolean).join(" · ");
  };
}

export function ActivityLog({ users, onClose }: { users: User[]; onClose(): void }) {
  const { store, t, notify } = useApp();
  const { dateTime } = useDates();
  const write = useActivityText();
  const [userId, setUserId] = useState("");
  const [view, setView] = useState<"important" | "all">("important");
  const [limit, setLimit] = useState(PAGE);
  const [rows, setRows] = useState<Activity[] | null>(null);
  useEffect(() => {
    let current = true;
    store.access.activity({ userId: userId || null, important: view === "important", limit: limit + 1 }).then(
      (found) => { if (current) setRows(found); }, (error: unknown) => { console.error(error); notify("error_load", true); });
    return () => { current = false; };
  }, [store, userId, view, limit, notify]);

  return (
    <Modal wide title={t("activity")} onClose={onClose}>
      <div className="pair">
        <Segments label={t("activity_show")} value={view} onPick={(next) => { setView(next); setLimit(PAGE); }} options={[{ value: "important", label: t("activity_important") }, { value: "all", label: t("activity_all") }]} />
        {users.length > 1 && (
          <SelectField label={t("user_name")} value={userId} onText={(id) => { setUserId(id); setLimit(PAGE); }}
            options={[{ value: "", label: t("activity_everyone") }, ...users.map((user) => ({ value: user.id, label: user.name }))]} />
        )}
      </div>
      {rows && !rows.length && <p className="muted">{t("activity_empty")}</p>}
      {rows && rows.length > 0 && (
        <div>
          {rows.slice(0, limit).map((row) => (
            <div className="list-row" key={row.id}>
              <span>{write(row)}<br /><small className="muted">{[row.user, row.approvedBy && t("approved_by", { name: row.approvedBy }), dateTime(row.at)].filter(Boolean).join(" · ")}</small></span>
            </div>
          ))}
        </div>
      )}
      {rows && rows.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>{t("show_more")}</button>}
      <div className="actions"><button type="button" className="button primary" onClick={onClose}>{t("close")}</button></div>
    </Modal>
  );
}
