import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  checkBusiness, CURRENCIES, formatScaled, getCurrency, parseScaled, RATE_DECIMALS,
  type Business, type BusinessInput, type Issues, type NumberFormat,
} from "@cruzventa/core";
import { StoreError, type Store } from "@cruzventa/db";
import { SelectField, TextField } from "../components.tsx";
import { focusFirstError, issueKey } from "../form.ts";
import type { Translate } from "../i18n/index.ts";

const COMMA_DECIMAL = new Set(["ARS", "BOB", "BRL", "CLP", "COP", "CRC", "EUR", "PYG", "UYU", "VES"]);
const usualFormat = (currency: string): NumberFormat => (COMMA_DECIMAL.has(currency) ? "dot-comma" : "comma-dot");
const writeRate = (rate: number | null, format: NumberFormat) =>
  rate === null ? "" : formatScaled(rate, RATE_DECIMALS, format, { minDecimals: 2, grouping: false });

interface Props {
  store: Store;
  t: Translate;
  business: Business | null;
  currencyLocked?: boolean;
  saving: boolean;
  run(action: () => Promise<void>): Promise<void>;
  onSaved(business: Business): void;
  onDirty?(dirty: boolean): void;
  extra?: (draft: BusinessInput, change: (values: Partial<BusinessInput>) => void) => ReactNode;
}

/** First setup and, later, the business section of Settings. */
export function BusinessForm({ store, t, business, currencyLocked = false, saving, run, onSaved, onDirty, extra }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<BusinessInput>(business ?? {
    name: "", phone: "", address: "", baseCurrency: "", secondCurrency: null, exchangeRate: null,
    numberFormat: "comma-dot", pricesIncludeTax: true,
  });
  const [rateText, setRateText] = useState(writeRate(draft.exchangeRate, draft.numberFormat));
  const [issues, setIssues] = useState<Issues<BusinessInput>>({});

  function change(values: Partial<BusinessInput>) {
    setDraft((old) => ({ ...old, ...values }));
    setIssues((old) => Object.fromEntries(Object.entries(old).filter(([key]) => !(key in values))));
    onDirty?.(true);
  }
  function changeFormat(numberFormat: NumberFormat) {
    const rate = parseScaled(rateText, RATE_DECIMALS, draft.numberFormat);
    if (rate !== null) setRateText(writeRate(rate, numberFormat));
    change({ numberFormat });
  }
  function changeBase(baseCurrency: string) {
    change({ baseCurrency });
    if (!business && baseCurrency) changeFormat(usualFormat(baseCurrency));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const input = { ...draft, exchangeRate: draft.secondCurrency ? parseScaled(rateText, RATE_DECIMALS, draft.numberFormat) : null };
    const found = checkBusiness(input);
    setIssues(found);
    if (Object.keys(found).length) return focusFirstError(form.current);
    void run(async () => {
      try {
        const saved = await store.saveBusiness(input);
        setDraft(saved);
        setRateText(writeRate(saved.exchangeRate, saved.numberFormat));
        onDirty?.(false);
        onSaved(saved);
      } catch (error) {
        if (!(error instanceof StoreError && error.reason === "invalid")) throw error;
        setIssues(checkBusiness(input));
      }
    });
  }

  const problem = (key: keyof BusinessInput) => {
    const issue = issues[key];
    return issue && t(issueKey(issue), { example: writeRate(36_500_000, draft.numberFormat) });
  };
  const currencies = CURRENCIES
    .map(({ code }) => ({ value: code, label: `${t(`currency_${code}` as "currency_USD")} (${code})` }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return (
    <form ref={form} className="stack" onSubmit={submit} noValidate>
      <section className="panel stack">
        <h2>{t("business")}</h2>
        <TextField label={t("business_name")} value={draft.name} maxLength={80} error={problem("name")} onText={(name) => change({ name })} />
        {business && (
          <div className="pair">
            <TextField label={t("business_phone")} aside={t("optional")} type="tel" maxLength={40} value={draft.phone} error={problem("phone")} onText={(phone) => change({ phone })} />
            <TextField label={t("business_address")} aside={t("optional")} maxLength={200} value={draft.address} error={problem("address")} onText={(address) => change({ address })} />
          </div>
        )}
      </section>
      <section className="panel stack">
        <h2>{t("money")}</h2>
        <div className="pair wide">
          <SelectField label={t("base_currency")} value={draft.baseCurrency} disabled={currencyLocked} error={problem("baseCurrency")}
            note={t(currencyLocked ? "base_currency_locked" : "base_currency_hint")} onText={changeBase}
            options={[...(draft.baseCurrency ? [] : [{ value: "", label: t("choose_currency") }]), ...currencies]} />
          <SelectField label={t("second_currency")} value={draft.secondCurrency ?? ""} error={problem("secondCurrency")}
            onText={(code) => {
              if (code !== (draft.secondCurrency ?? "")) setRateText("");
              change({ secondCurrency: code || null, exchangeRate: null });
            }}
            options={[{ value: "", label: t("only_one_currency") }, ...currencies]} />
        </div>
        {draft.secondCurrency && draft.baseCurrency && (
          <TextField label={t("exchange_rate")} inputMode="decimal" value={rateText} error={problem("exchangeRate")}
            note={t("exchange_rate_of", { second: getCurrency(draft.secondCurrency).code, base: getCurrency(draft.baseCurrency).code })}
            onText={(text) => { setRateText(text); change({ exchangeRate: null }); }} />
        )}
        <SelectField label={t("number_format")} value={draft.numberFormat} onText={(value) => changeFormat(value as NumberFormat)}
          options={[{ value: "comma-dot", label: "1,234.50" }, { value: "dot-comma", label: "1.234,50" }]} />
        {extra?.(draft, change)}
      </section>
      <button className="button primary large" aria-disabled={saving}>{t(saving ? "saving" : business ? "save" : "setup_start")}</button>
    </form>
  );
}
