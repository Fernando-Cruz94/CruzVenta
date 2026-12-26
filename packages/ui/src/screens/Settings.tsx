import { useCallback, useEffect, useState, type FormEvent } from "react";
import { checkTax, formatScaled, parseScaled, TAX_DECIMALS, type Tax } from "@cruzventa/core";
import { StoreError } from "@cruzventa/db";
import { Modal, Segments, TextField } from "../components.tsx";
import { useApp, useDirty } from "../context.tsx";
import { issueKey, useSaving } from "../form.ts";
import { CATALOGS, LANGUAGE_NAMES, type Language } from "../i18n/index.ts";
import { BackupPanel } from "./Backup.tsx";
import { BusinessForm } from "./BusinessForm.tsx";
import { LookPanel, ModulesPanel } from "./LookPanel.tsx";
import { UsersPanel } from "./Users.tsx";

export function Settings() {
  const { store, platform, business, setBusiness, t, notify, ask, language, setLanguage, theme, setTheme, can, allow } = useApp();
  const { saving, run } = useSaving();
  const [dirty, setDirty] = useState(false);
  useDirty("business", dirty);
  // An owner's approval ends when the program is locked.
  const [approved, setApproved] = useState(false);
  useEffect(() => () => setApproved(false), []);
  const isOpen = can("settings") || approved;

  return (
    <div className="page">
      <div className="stack narrow">
        <h1 tabIndex={-1}>{t("nav_settings")}</h1>
        {!isOpen && (
          <section className="panel stack">
            <p>{t("settings_owner")}</p>
            <div className="actions start"><button type="button" className="button primary" onClick={() => void allow("settings").then(setApproved)}>{t("settings_owner_open")}</button></div>
          </section>
        )}
        {isOpen && <><BusinessForm store={store} t={t} language={language} business={business} saving={saving} run={run} onDirty={setDirty}
          confirmCurrency={(currency) => ask({
            title: t("currency_change_title", { currency: t(`currency_${currency}` as "currency_USD") }),
            body: t("currency_change_body"), yes: t("currency_change_yes"),
          })}
          onSaved={(saved) => { setBusiness(saved); notify("saved"); }}
          extra={(draft, change) => (
            <label className="check">
              <input type="checkbox" checked={draft.pricesIncludeTax} onChange={(event) => change({ pricesIncludeTax: event.target.checked })} />
              <span>{t("prices_include_tax")}<br /><span className="muted">{t("prices_include_tax_hint")}</span></span>
            </label>
          )} />
        <LookPanel />
        <ModulesPanel />
        <Taxes />
        {can("users") && <UsersPanel />}
        <BackupPanel /></>}
        <section className="panel stack">
          <h2>{t("appearance")}</h2>
          <Segments label={t("theme")} value={theme} onPick={setTheme}
            options={[{ value: "system", label: t("theme_system") }, { value: "light", label: t("theme_light") }, { value: "dark", label: t("theme_dark") }]} />
          <Segments label={t("language")} value={language} onPick={setLanguage}
            options={(Object.keys(CATALOGS) as Language[]).map((value) => ({ value, label: LANGUAGE_NAMES[value] }))} />
        </section>
        <p className="muted">{t("app_name")} · {t("version", { version: platform.version })}</p>
      </div>
    </div>
  );
}

function Taxes() {
  const { store, business, t, notify, ask } = useApp();
  const { run } = useSaving();
  const [taxes, setTaxes] = useState<Tax[]>([]);
  const [editing, setEditing] = useState<Tax | "new" | null>(null);
  const load = useCallback(
    () => store.listTaxes().then(setTaxes, () => notify("error_load", true)), [store, notify]);
  useEffect(() => void load(), [load]);

  async function remove(tax: Tax) {
    if (!(await ask({ title: t("tax_remove_title", { name: tax.name }), body: t("tax_remove_body"), yes: t("remove"), danger: true }))) return;
    await run(async () => {
      try {
        await store.deleteTax(tax.id);
        await load();
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "tax_in_use")) throw error;
        notify("issue_tax_in_use", true);
      }
    });
  }

  return (
    <section className="panel stack">
      <div className="row">
        <h2>{t("taxes")}</h2>
        <button type="button" className="button" onClick={() => setEditing("new")}>{t("add")}</button>
      </div>
      {!taxes.length && <p className="muted">{t("taxes_empty")}</p>}
      {taxes.length > 0 && (
        <div>
          {taxes.map((tax) => (
            <div className="list-row" key={tax.id}>
              <span>{tax.name}, {formatScaled(tax.rate, TAX_DECIMALS, business.numberFormat, { minDecimals: 0 })}%</span>
              <button type="button" className="button" aria-label={`${t("edit")}: ${tax.name}`} onClick={() => setEditing(tax)}>{t("edit")}</button>
              <button type="button" className="button danger" aria-label={`${t("remove")}: ${tax.name}`} onClick={() => void remove(tax)}>{t("remove")}</button>
            </div>
          ))}
        </div>
      )}
      {editing && <TaxDialog tax={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </section>
  );
}

function TaxDialog({ tax, onClose, onSaved }: { tax: Tax | null; onClose(): void; onSaved(): void }) {
  const { store, business, t } = useApp();
  const { saving, run } = useSaving();
  const format = business.numberFormat;
  const [name, setName] = useState(tax?.name ?? "");
  const [rateText, setRateText] = useState(tax ? formatScaled(tax.rate, TAX_DECIMALS, format, { minDecimals: 0 }) : "");
  const [checked, setChecked] = useState(false);
  const input = { name, rate: parseScaled(rateText, TAX_DECIMALS, format) ?? -1 };
  const issues = checked ? checkTax(input) : {};

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(checkTax(input)).length) return;
    void run(async () => { await store.saveTax(input, tax?.id); onSaved(); });
  }
  return (
    <Modal title={t(tax ? "tax_edit" : "tax_new")} onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate>
        <TextField label={t("tax_name")} note={t("tax_name_example")} maxLength={80} value={name} error={issues.name && t(issueKey(issues.name))} onText={setName} />
        <TextField label={t("tax_rate")} inputMode="decimal" value={rateText} onText={setRateText}
          error={issues.rate && t(issueKey(issues.rate), { example: "15" })} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t("save")}</button>
        </div>
      </form>
    </Modal>
  );
}
