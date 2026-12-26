import { useMemo, useRef, useState, type ReactNode } from "react";
import { readProductRows, readSpreadsheet, SpreadsheetError, type ProductRow } from "@cruzventa/core";
import { BACKUP_AT, EXPORTS, MAX_IMPORT, StoreError, type ExportKind, type ImportPreview } from "@cruzventa/db";
import { Modal, Segments, TextField } from "../components.tsx";
import { useApp, useBack } from "../context.tsx";
import { exportFile, sheetWords, templateFile } from "../excel.ts";
import { useSaving } from "../form.ts";
import type { MessageKey } from "../i18n/index.ts";
import { PERIODS, periodMarks, writeDay, type Period } from "../periods.ts";
import { XLSX, type SharedFile } from "../platform.ts";
import { AllowedOnly, HomeTitle, useExpenseNames } from "./BillParts.tsx";
import { useMoney, useSaveId } from "./ShiftDialogs.tsx";

const PAGE = 30;

/** Takes the data of the business out to Excel, and brings products in. */
export function Excel() {
  const { t, go } = useApp();
  useBack(true, () => go("home"));
  return (
    <AllowedOnly action="excel" title={t("excel")} message={t("excel_owner")}>
      <div className="page">
        <div className="stack narrow">
          <HomeTitle title={t("excel")} onBack={() => go("home")} />
          <Export />
          <Import />
        </div>
      </div>
    </AllowedOnly>
  );
}

/** Makes a file and gives it to the person. One at a time. */
function useDelivery() {
  const { platform: { files }, t, notify } = useApp();
  const [working, setWorking] = useState(false);
  async function deliver(make: () => Promise<SharedFile>, send: (file: SharedFile) => Promise<unknown>, done?: () => Promise<void>) {
    if (working) return;
    setWorking(true);
    try {
      const sent = await send(await make());
      if (sent === false) return;
      await done?.();
      if (send === files.save) notify("excel_saved");
    } catch (error) {
      console.error(error);
      notify(error instanceof SpreadsheetError ? "export_too_big" : "excel_failed", true);
    } finally {
      setWorking(false);
    }
  }
  const buttons = (make: () => Promise<SharedFile>, done?: () => Promise<void>, save: MessageKey = "excel_save", main = true): ReactNode => (
    <>
      {files.share && <button type="button" className="button" aria-disabled={working} onClick={() => void deliver(make, files.share!, done)}>{t("excel_share")}</button>}
      <button type="button" className={main ? "button primary" : "button"} aria-disabled={working} onClick={() => void deliver(make, files.save, done)}>{t(working ? "excel_working" : save)}</button>
    </>
  );
  return { working, buttons };
}

function Export() {
  const { store, business, uses, t } = useApp();
  const names = useExpenseNames();
  const { buttons } = useDelivery();
  const [what, setWhat] = useState<ExportKind>("sales");
  const [period, setPeriod] = useState<Period>("month");
  const [from, setFrom] = useState(() => writeDay(new Date()));
  const [to, setTo] = useState(() => writeDay(new Date()));
  const hasDates = what === "sales" || what === "bills";
  const range = useMemo(() => periodMarks(period, new Date(), from, to), [period, from, to]);
  const make = () => {
    const marks = range!.marks;
    const [first, last] = [new Date(marks[0]!), new Date(Date.parse(marks.at(-1)!) - 1)].map(writeDay) as [string, string];
    const dates = !hasDates ? writeDay(new Date()) : first === last ? first : `${first} ${last}`;
    return exportFile(what, { store, t, currency: business.baseCurrency, business: business.name, marks, dates, expense: names.name });
  };
  return (
    <section className="panel stack">
      <h2>{t("export")}</h2>
      <Segments label={t("export_what")} value={what} onPick={(value) => setWhat(value)} options={EXPORTS.filter((value) => (value !== "bills" && value !== "customers") || uses(value)).map((value) => ({ value, label: t(`export_${value}`) }))} />
      <p className="muted">{t(`export_${what}_hint`)}</p>
      {hasDates && <Segments label={t("period")} value={period} onPick={(value) => setPeriod(value)} options={PERIODS.map((value) => ({ value, label: t(`period_${value}`) }))} />}
      {hasDates && period === "custom" && (
        <div className="pair">
          <TextField label={t("period_from")} type="date" value={from} onText={setFrom} error={!range && t("period_wrong")} />
          <TextField label={t("period_to")} type="date" value={to} onText={setTo} />
        </div>
      )}
      {(range || !hasDates) && <div className="actions">{buttons(make, () => store.exports.log(what))}</div>}
    </section>
  );
}

function Import() {
  const { store, platform, business, t } = useApp();
  const { buttons } = useDelivery();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [found, setFound] = useState<{ rows: ProductRow[]; preview: ImportPreview } | null>(null);

  async function pick(field: HTMLInputElement) {
    const file = field.files?.[0];
    field.value = "";
    if (!file || reading) return;
    setProblem(null);
    setReading(true);
    try {
      const rows = await readSpreadsheet(new Uint8Array(await file.arrayBuffer()), (sheet) => readProductRows(sheet, sheetWords(), business));
      if (!rows) return setProblem("import_no_titles");
      if (!rows.length) return setProblem("import_empty");
      setFound({ rows, preview: await store.products.preview(rows) });
    } catch (error) {
      // A file that is not the right one is not a failure of the program.
      (error instanceof SpreadsheetError ? console.warn : console.error)(error);
      setProblem(error instanceof SpreadsheetError ? `import_${error.reason}` : error instanceof StoreError && error.reason === "too_many" ? "import_too_many" : "import_damaged");
    } finally {
      setReading(false);
    }
  }
  const template = async () => templateFile(t, (await store.listTaxes()).map((tax) => tax.name));
  return (
    <section className="panel stack">
      <h2>{t("import")}</h2>
      <p>{t("import_intro")}</p>
      <p className="muted">{t("import_rules")}</p>
      {problem && <p className="field-error" role="alert">{t(problem, { count: MAX_IMPORT })}</p>}
      <div className="actions">
        {buttons(template, undefined, "import_template", false)}
        <button type="button" className="button primary" aria-disabled={reading} onClick={() => { if (!reading) input.current?.click(); }}>{t(reading ? "import_reading" : "import_choose")}</button>
      </div>
      {/* Files that come from a chat often do not say what they are, and a phone would not let anybody choose them. */}
      <input ref={input} type="file" hidden accept={platform.files.share ? undefined : `.xlsx,${XLSX}`} onChange={(event) => void pick(event.currentTarget)} />
      {found && <ImportDialog {...found} onClose={() => setFound(null)} />}
    </section>
  );
}

/** What the file would do. Nothing is saved until the person says so. */
function ImportDialog({ rows, preview, onClose }: { rows: ProductRow[]; preview: ImportPreview; onClose(): void }) {
  const { store, platform, business, t, notify, go } = useApp();
  const { saving, run } = useSaving();
  const id = useSaveId();
  const money = useMoney();
  const [problems, setProblems] = useState(PAGE);
  const [prices, setPrices] = useState(PAGE);
  const { created, changed, same, categories, stockIgnored } = preview;
  const good = created.length + changed.length;
  const newPrices = changed.filter((one) => one.price !== null);
  const show = (amount: number) => money.show(amount, business.baseCurrency);

  const save = () => run(async () => {
    try {
      await store.setPreference(BACKUP_AT, new Date().toISOString());
      await platform.backups.create("import");
    } catch (error) {
      console.error(error);
      return notify("import_copy_failed", true);
    }
    await store.products.save(id, rows);
    notify("import_done");
    go("products");
  });
  return (
    <Modal wide title={t("import_preview")} onClose={() => { if (!saving) onClose(); }}>
      <div>
        {([["import_new", created.length], ["import_changed", changed.length], ["import_same", same], ["import_problems", preview.problems.length]] as const).map(([key, count]) => (
          <div className="detail-row" key={key}><span>{t(key)}</span><b className={key === "import_problems" && count ? "loss" : undefined}>{count}</b></div>
        ))}
      </div>
      {categories.length > 0 && <p className="muted">{t("import_categories", { names: categories.join(", ") })}</p>}
      {stockIgnored > 0 && <p className="muted">{t("import_stock_ignored", { count: stockIgnored })}</p>}
      {preview.problems.length > 0 && (
        <div>
          <h3>{t("import_problems_title")}</h3>
          {preview.problems.slice(0, problems).map((one) => (
            <div className="list-row" key={one.row}><span><strong>{t("import_row", { row: one.row })}{one.name && ` · ${one.name}`}</strong><br /><small className="loss">{t(`row_${one.issue}`, { detail: one.detail })}</small></span></div>
          ))}
          {preview.problems.length > problems && <button type="button" className="button" onClick={() => setProblems(problems + PAGE)}>{t("show_more")}</button>}
        </div>
      )}
      {newPrices.length > 0 && (
        <div>
          <h3>{t("import_prices", { count: newPrices.length })}</h3>
          {newPrices.slice(0, prices).map((one) => <div className="detail-row" key={one.row}><span>{one.name}</span><span>{show(one.price!.from)} → {show(one.price!.to)}</span></div>)}
          {newPrices.length > prices && <button type="button" className="button" onClick={() => setPrices(prices + PAGE)}>{t("show_more")}</button>}
        </div>
      )}
      {good > 0 && preview.problems.length > 0 && <div className="notice"><span>{t("import_partial")}</span></div>}
      {!good && <p>{t("import_nothing")}</p>}
      <div className="actions">
        <button type="button" className="button" onClick={() => { if (!saving) onClose(); }}>{t(good ? "cancel" : "close")}</button>
        {good > 0 && <button type="button" className="button primary" aria-disabled={saving} onClick={() => void save()}>{saving ? t("saving") : t(good === 1 ? "import_save_one" : "import_save", { count: good })}</button>}
      </div>
    </Modal>
  );
}
