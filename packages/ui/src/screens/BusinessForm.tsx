import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  checkBusiness, COUNTRIES, CURRENCIES, formatMoney, formatScaled, getCurrency, parseScaled, RATE_DECIMALS, roundingSteps, SHOP_KINDS, TAX_DECIMALS,
  type Business, type BusinessInput, type Issues, type NumberFormat, type Shop,
} from "@cruzventa/core";
import { StoreError, type Store } from "@cruzventa/db";
import { SelectField, TextField } from "../components.tsx";
import { focusFirstError, issueKey } from "../form.ts";
import type { Language, Translate } from "../i18n/index.ts";
import { countryNames, starter } from "../starter.ts";

const writeRate = (rate: number | null, format: NumberFormat) =>
  rate === null ? "" : formatScaled(rate, RATE_DECIMALS, format, { minDecimals: 2 });

interface Props {
  store: Store;
  t: Translate;
  language: Language;
  business: Business | null;
  /** Asks before existing prices move to another currency. */
  confirmCurrency?(currency: string): Promise<boolean>;
  saving: boolean;
  run(action: () => Promise<void>): Promise<void>;
  onSaved(business: Business): void;
  onDirty?(dirty: boolean): void;
  extra?: (draft: BusinessInput, change: (values: Partial<BusinessInput>) => void) => ReactNode;
}

/** First setup and, later, the business section of Settings. */
export function BusinessForm({ store, t, language, business, confirmCurrency, saving, run, onSaved, onDirty, extra }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<BusinessInput>(business ?? {
    name: "", phone: "", address: "", baseCurrency: "", secondCurrency: null, exchangeRate: null,
    numberFormat: "comma-dot", pricesIncludeTax: true, cashRounding: 0,
  });
  const [rateText, setRateText] = useState(writeRate(draft.exchangeRate, draft.numberFormat));
  const [country, setCountry] = useState("");
  const [shop, setShop] = useState<Shop | "">("");
  const template = COUNTRIES.find(({ code }) => code === country) ?? null;
  const start = starter(t, template, shop || null);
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
    // The old rate was a price in the old currency. Picking the second currency swaps the two.
    const secondCurrency = draft.secondCurrency === baseCurrency ? draft.baseCurrency || null : draft.secondCurrency;
    setRateText("");
    change({ baseCurrency, secondCurrency, exchangeRate: null, cashRounding: 0 });
  }

  function pickCountry(code: string) {
    setCountry(code);
    const found = COUNTRIES.find((one) => one.code === code);
    if (!found) return;
    setRateText("");
    change({ baseCurrency: found.currency, secondCurrency: found.second, exchangeRate: null });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const input = { ...draft, exchangeRate: draft.secondCurrency ? parseScaled(rateText, RATE_DECIMALS, draft.numberFormat) : null };
    const found = checkBusiness(input);
    setIssues(found);
    if (Object.keys(found).length) return focusFirstError(form.current);
    void run(async () => {
      try {
        const saved = await store.saveBusiness(input, { start: business ? undefined : start }).catch(async (error: unknown) => {
          if (!(error instanceof StoreError && error.reason === "currency_change")) throw error;
          return (await confirmCurrency?.(input.baseCurrency)) ? store.saveBusiness(input, { keepPriceNumbers: true }) : null;
        });
        if (!saved) return;
        setDraft(saved);
        setRateText(writeRate(saved.exchangeRate, saved.numberFormat));
        onDirty?.(false);
        onSaved(saved);
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
        if (error.reason === "currency_prices_too_big") setIssues({ baseCurrency: error.reason });
        else if (error.reason === "orders_open") setIssues({ baseCurrency: "currency_orders" });
        else if (error.reason === "invalid") setIssues(checkBusiness(input));
        else throw error;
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

  const nameOf = countryNames(language);
  const countries = COUNTRIES.map(({ code }) => ({ value: code, label: nameOf(code) })).sort((a, b) => a.label.localeCompare(b.label, language));
  const promises = [
    ...start.taxes.map((tax) => t("start_tax", { name: tax.name, rate: formatScaled(tax.rate, TAX_DECIMALS, draft.numberFormat, { minDecimals: 0 }) })),
    ...(start.categories.length ? [t("start_categories", { names: start.categories.map((one) => one.name).join(", ") })] : []),
    ...(start.modulesOff.length ? [t("start_modules", { names: start.modulesOff.map((one) => t(`module_${one}`)).join(", ") })] : []),
  ];

  return (
    <form ref={form} className="stack" onSubmit={submit} noValidate>
      <section className="panel stack">
        <h2>{t("business")}</h2>
        <TextField label={t("business_name")} value={draft.name} maxLength={80} error={problem("name")} onText={(name) => change({ name })} />
        {business && (
          <div className="pair">
            <TextField label={t("business_phone")} aside={t("optional")} type="tel" maxLength={40} value={draft.phone} error={problem("phone")} onText={(phone) => change({ phone })} />
            <TextField label={t("business_address")} aside={t("optional")} maxLength={200} value={draft.address} error={problem("address")} onText={(address) => change({ address })} />
            <TextField label={t("ticket_message")} aside={t("optional")} note={t("ticket_message_hint")} maxLength={200} value={draft.ticketMessage ?? ""} error={problem("ticketMessage")} onText={(ticketMessage) => change({ ticketMessage })} />
          </div>
        )}
        {!business && (
          <div className="pair wide">
            <SelectField label={t("country")} aside={t("optional")} value={country} onText={pickCountry} options={[{ value: "", label: t("country_none") }, ...countries]} />
            <SelectField label={t("shop")} aside={t("optional")} value={shop} onText={(value) => setShop(value as Shop | "")} options={[{ value: "", label: t("shop_none") }, ...SHOP_KINDS.map((value) => ({ value, label: t(`shop_${value}`) }))]} />
          </div>
        )}
        {!business && promises.length > 0 && <div className="field-note start-list" aria-live="polite"><b>{t("start_title")}</b><ul>{promises.map((text) => <li key={text}>{text}</li>)}</ul>{t("start_change")}</div>}
      </section>
      <section className="panel stack">
        <h2>{t("money")}</h2>
        <div className="pair wide">
          <SelectField label={t("base_currency")} value={draft.baseCurrency} error={problem("baseCurrency")}
            note={t("base_currency_hint")} onText={changeBase}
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
            onBlur={() => {
              const rate = parseScaled(rateText, RATE_DECIMALS, draft.numberFormat);
              if (rate !== null) setRateText(writeRate(rate, draft.numberFormat));
            }}
            onText={(text) => { setRateText(text); change({ exchangeRate: null }); }} />
        )}
        {business && (
          <SelectField label={t("cash_rounding")} aside={t("optional")} note={t("cash_rounding_hint")} value={String(draft.cashRounding)}
            onText={(value) => change({ cashRounding: Number(value) })}
            options={[{ value: "0", label: t("cash_rounding_off") }, ...roundingSteps(draft.baseCurrency)
              .map((step) => ({ value: String(step), label: formatMoney(step, draft.baseCurrency, draft.numberFormat, draft.secondCurrency) }))]} />
        )}
        {business && (
          <SelectField label={t("number_format")} aside={t("optional")} note={t("number_format_hint")} value={draft.numberFormat}
            onText={(value) => changeFormat(value as NumberFormat)}
            options={[{ value: "comma-dot", label: t("number_format_usual", { example: "1,234.50" }) }, { value: "dot-comma", label: "1.234,50" }]} />
        )}
        {extra?.(draft, change)}
      </section>
      <button className="button primary large" aria-disabled={saving}>{t(saving ? "saving" : business ? "save" : "setup_start")}</button>
    </form>
  );
}
