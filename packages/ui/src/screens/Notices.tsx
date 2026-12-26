import { useCallback, useEffect, useState } from "react";
import { daysWithoutCopy } from "@cruzventa/core";
import { useApp } from "../context.tsx";
import { saveCopy, useDates } from "../backup.ts";
import { useSaving } from "../form.ts";

/** Reminds that a shift of another day is still open. */
export function ForgottenShift({ link }: { link?: boolean }) {
  const { shift, shiftForgotten, go, t } = useApp();
  const { dateTime } = useDates();
  if (!shift || !shiftForgotten) return null;
  return (
    <div className="notice" role="status">
      <span>{t("shift_forgotten", { date: dateTime(shift.openedAt) })}</span>
      {link && <button type="button" className="button" onClick={() => go("cash")}>{t("shift_go")}</button>}
    </div>
  );
}

/** Reminds to keep a copy outside this device. The automatic ones would be lost with it. */
export function CopyReminder() {
  const app = useApp();
  const { store, t } = app;
  const { saving, run } = useSaving();
  const [days, setDays] = useState<number | null>(null);
  const load = useCallback(async () => {
    const [copiedAt, firstSaleAt] = await Promise.all([store.getPreference("copied_at"), store.sales.firstAt()]);
    setDays(daysWithoutCopy(copiedAt, firstSaleAt, new Date()));
  }, [store]);
  useEffect(() => { load().catch(console.error); }, [load]);
  // Only an owner can save it.
  if (days === null || !app.can("settings")) return null;
  return (
    <div className="notice" role="status">
      <span>{t("backup_remind", { days })}</span>
      <button type="button" className="button" aria-disabled={saving} onClick={() => void run(async () => { if (await saveCopy(app)) await load(); })}>
        {t(saving ? "backup_saving" : "backup_save")}
      </button>
    </div>
  );
}
