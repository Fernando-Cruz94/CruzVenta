import { useCallback, useEffect, useRef, useState } from "react";
import type { BackupFile, BackupSummary } from "@cruzventa/db";
import { datesIn, saveCopy, useDates } from "../backup.ts";
import { Modal } from "../components.tsx";
import { useApp } from "../context.tsx";
import { useSaving } from "../form.ts";
import type { Language, MessageKey, Translate } from "../i18n/index.ts";
import type { Platform } from "../platform.ts";

export function BackupPanel() {
  const app = useApp();
  const { store, platform, language, t, confirmLeave } = app;
  const { dateTime } = useDates();
  const { saving, run } = useSaving();
  const [state, setState] = useState<{ auto: string | null; out: string | null } | null>(null);
  const load = useCallback(async () => {
    const [files, out] = await Promise.all([platform.backups.list(), store.getPreference("copied_at")]);
    setState({ auto: files.find((file) => file.reason === "daily" || file.reason === "shift")?.at ?? null, out });
  }, [platform, store]);
  useEffect(() => { load().catch(console.error); }, [load]);

  return (
    <section className="panel stack">
      <h2>{t("backup")}</h2>
      <p>{t("backup_body")}</p>
      {state && (
        <p className="muted">
          {state.auto ? t("backup_last", { date: dateTime(state.auto) }) : t("backup_last_none")}<br />
          {state.out ? t("backup_out", { date: dateTime(state.out) }) : t("backup_out_none")}
        </p>
      )}
      <div className="actions start">
        <button type="button" className="button primary" aria-disabled={saving} onClick={() => void run(async () => { if (await saveCopy(app)) await load(); })}>
          {t(saving ? "backup_saving" : "backup_save")}
        </button>
        <Restore platform={platform} t={t} language={language} label={t("restore")} before={confirmLeave} />
      </div>
    </section>
  );
}

type Step =
  | { kind: "choose"; files: BackupFile[]; problem: MessageKey | null; busy: boolean }
  | { kind: "confirm"; summary: BackupSummary; at: string | null; busy: boolean; problem: MessageKey | null };

/** Goes back to a copy. It also works when the current data cannot be opened, so it needs nothing from it. */
export function Restore({ platform, t, language, label, before }: {
  platform: Platform; t: Translate; language: Language; label: string; before?(): Promise<boolean>;
}) {
  const [step, setStep] = useState<Step | null>(null);
  const busy = useRef(false);
  const { dateTime } = datesIn(language);

  async function start() {
    if (before && !(await before())) return;
    const files = await platform.backups.list().catch((error: unknown) => { console.error(error); return []; });
    setStep({ kind: "choose", files, problem: null, busy: false });
  }
  /** One thing at a time: a double tap never starts two. */
  async function once(work: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    try { await work(); } finally { busy.current = false; }
  }
  const pick = (choose: Extract<Step, { kind: "choose" }>, file: BackupFile | null) => once(async () => {
    setStep({ ...choose, problem: null, busy: true });
    try {
      const result = await platform.backups.prepare(file?.name ?? null);
      if (result.status === "ready") setStep({ kind: "confirm", summary: result.summary, at: file?.at ?? result.summary.at, busy: false, problem: null });
      else setStep({ ...choose, busy: false, problem: result.status === "invalid" ? "restore_invalid" : result.status === "newer" ? "restore_newer" : null });
    } catch (error) {
      console.error(error);
      setStep({ ...choose, busy: false, problem: "restore_invalid" });
    }
  });
  const use = (confirm: Extract<Step, { kind: "confirm" }>) => once(async () => {
    setStep({ ...confirm, busy: true, problem: null });
    try {
      await platform.backups.restore();
    } catch (error) {
      console.error(error);
      setStep({ ...confirm, busy: false, problem: "restore_failed" });
    }
  });
  const close = () => { if (!busy.current) setStep(null); };

  return (
    <>
      <button type="button" className="button" onClick={() => void start()}>{label}</button>
      {step?.kind === "choose" && (
        <Modal key="choose" title={t("restore_title")} onClose={close}>
          <p>{t("restore_from")}</p>
          {step.problem && <p className="field-error" role="alert">{t(step.problem)}</p>}
          {step.busy && <p role="status">{t("restore_checking")}</p>}
          <button type="button" className="button primary" aria-disabled={step.busy} onClick={() => void pick(step, null)}>{t("restore_file")}</button>
          {step.files.length > 0 && (
            <div>
              <h3>{t("restore_here")}</h3>
              {step.files.map((file) => (
                <button key={file.name} type="button" className="sale-row" aria-disabled={step.busy} onClick={() => void pick(step, file)}>
                  <span><strong>{dateTime(file.at)}</strong><small>{t(`restore_reason_${file.reason}`)}</small></span>
                </button>
              ))}
            </div>
          )}
          <div className="actions"><button type="button" className="button" onClick={close}>{t("cancel")}</button></div>
        </Modal>
      )}
      {step?.kind === "confirm" && (
        <Modal key="confirm" title={t("restore_confirm_title")} onClose={close}>
          <div>
            <div className="detail-row strong"><span>{step.summary.businessName}</span></div>
            {step.at && <div className="detail-row"><span>{t("restore_made")}</span><span>{dateTime(step.at)}</span></div>}
            <div className="detail-row"><span>{t("restore_products")}</span><span>{step.summary.products}</span></div>
            <div className="detail-row"><span>{t("restore_sales")}</span><span>{step.summary.sales}</span></div>
            {step.summary.lastSaleAt && <div className="detail-row"><span>{t("restore_last_sale")}</span><span>{dateTime(step.summary.lastSaleAt)}</span></div>}
          </div>
          <p>{t("restore_warning")}</p>
          {step.problem && <p className="field-error" role="alert">{t(step.problem)}</p>}
          <div className="actions">
            <button type="button" className="button" autoFocus aria-disabled={step.busy} onClick={close}>{t("cancel")}</button>
            <button type="button" className="button primary" aria-disabled={step.busy} onClick={() => void use(step)}>{t(step.busy ? "restore_working" : "restore_yes")}</button>
          </div>
        </Modal>
      )}
    </>
  );
}
