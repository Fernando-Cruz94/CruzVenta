import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isShiftForgotten, type Business } from "@cruzventa/core";
import { BACKUP_AT, SchemaError, Store, type Shift } from "@cruzventa/db";
import { Icon, Modal } from "./components.tsx";
import { AppProvider, goBack, type AppState, type Question, type Screen, type Theme } from "./context.tsx";
import { isLanguage, translator, type Language, type MessageKey, type Translate } from "./i18n/index.ts";
import type { Platform } from "./platform.ts";
import { BusinessForm } from "./screens/BusinessForm.tsx";
import { Restore } from "./screens/Backup.tsx";
import { Cash } from "./screens/Cash.tsx";
import { Inventory } from "./screens/Inventory.tsx";
import { Products } from "./screens/Products.tsx";
import { Sales } from "./screens/Sales.tsx";
import { Sell } from "./screens/Sell.tsx";
import { Settings } from "./screens/Settings.tsx";

interface Loaded {
  store: Store;
  business: Business | null;
  shift: Shift | null;
  language: Language;
  theme: Theme;
}

const isTheme = (value: string | null): value is Theme => value === "system" || value === "light" || value === "dark";

async function load(platform: Platform): Promise<Loaded> {
  const store = await Store.open(await platform.openDatabase());
  const [business, shift, language, theme] = await Promise.all([
    store.getBusiness(), store.cash.current(), store.getPreference("language"), store.getPreference("theme"),
  ]);
  return { store, business, shift, language: isLanguage(language) ? language : "es", theme: isTheme(theme) ? theme : "system" };
}

export function App({ platform }: { platform: Platform }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    platform.onBack?.(goBack);
    load(platform).then(setLoaded, (error: unknown) => {
      console.error(error);
      const reason = error instanceof SchemaError ? error.reason : null;
      setFailure(reason === "newer" ? "open_newer_body" : reason === "no_backup" ? "open_no_backup_body" : "open_failed_body");
    });
  }, [platform]);

  const t = translator(loaded?.language ?? "es");
  if (failure) return <main className="empty" role="alert"><h1>{t("open_failed_title")}</h1><p>{t(failure)}</p>
    <Restore platform={platform} t={t} language="es" label={t("restore")} /></main>;
  if (!loaded) return <main className="empty muted">{t("loading")}</main>;
  return <Ready platform={platform} loaded={loaded} />;
}

/** Draws a message over any open dialog, not behind it. */
const showAbove = (element: HTMLElement | null) => element?.showPopover();

const SCREENS: Array<{ id: Screen; label: MessageKey }> = [
  { id: "sell", label: "nav_sell" }, { id: "products", label: "nav_products" }, { id: "stock", label: "nav_stock" }, { id: "cash", label: "nav_cash" },
  { id: "sales", label: "nav_sales" }, { id: "settings", label: "nav_settings" },
];
const VIEWS: Record<Screen, () => ReactNode> = { sell: Sell, products: Products, stock: Inventory, cash: Cash, sales: Sales, settings: Settings };

function Ready({ platform, loaded }: { platform: Platform; loaded: Loaded }) {
  const { store } = loaded;
  const [business, setBusiness] = useState(loaded.business);
  const [shift, setShift] = useState(loaded.shift);
  const [now, setNow] = useState(() => new Date());
  const [language, setLanguage] = useState(loaded.language);
  const [theme, setTheme] = useState(loaded.theme);
  const [screen, setScreen] = useState<Screen>("sell");
  const [toast, setToast] = useState<{ key: MessageKey; isError: boolean; id: number } | null>(null);
  const [question, setQuestion] = useState<(Question & { answer(yes: boolean): void }) | null>(null);
  const [setupSaving, setSetupSaving] = useState(false);
  const dirty = useRef(new Set<string>());
  const t = useMemo(() => translator(language), [language]);

  const notify = useCallback((key: MessageKey, isError = false) => setToast({ key, isError, id: Date.now() }), []);
  useEffect(() => {
    if (!toast || toast.isError) return;
    const timer = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => { document.documentElement.lang = language; }, [language]);
  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "system" ? system.matches : theme === "dark";
      document.documentElement.dataset.theme = dark ? "dark" : "light";
      platform.onTheme?.(dark);
    };
    apply();
    system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [theme, platform]);

  const ask = useCallback((next: Question) => new Promise<boolean>((resolve) => {
    setQuestion({ ...next, answer: (yes) => { setQuestion(null); resolve(yes); } });
  }), []);
  const setDirty = useCallback((owner: string, value: boolean) => {
    if (value) dirty.current.add(owner);
    else dirty.current.delete(owner);
  }, []);
  const confirmLeave = useCallback(async () => {
    if (!dirty.current.size) return true;
    return ask({ title: t("discard_title"), body: t("discard_body"), yes: t("discard_yes"), no: t("discard_no"), danger: true });
  }, [ask, t]);
  const remember = useCallback((key: string, value: string) => {
    store.setPreference(key, value).catch((error: unknown) => { console.error(error); notify("error_save", true); });
  }, [store, notify]);

  const go = useCallback(async (next: Screen) => { if (await confirmLeave()) setScreen(next); }, [confirmLeave]);

  const backUp = useCallback(async (reason: "daily" | "shift") => {
    try {
      await store.setPreference(BACKUP_AT, new Date().toISOString());
      await platform.backups.create(reason);
    } catch (error) {
      console.error(error);
      notify("backup_failed", true);
    }
  }, [store, platform, notify]);
  const ready = business !== null;
  useEffect(() => {
    if (!ready) return;
    let working = false;
    /** One copy a day, also when the program stays open for many. */
    const check = async () => {
      setNow(new Date());
      if (working) return;
      working = true;
      try {
        const today = new Date().toDateString();
        const files = await platform.backups.list();
        if (!files.some((file) => (file.reason === "daily" || file.reason === "shift") && new Date(file.at).toDateString() === today)) await backUp("daily");
      } catch (error) {
        console.error(error);
        notify("backup_failed", true);
      } finally {
        working = false;
      }
    };
    const first = setTimeout(() => void check(), 1500);
    const timer = setInterval(() => void check(), 15 * 60_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [ready, platform, backUp, notify]);
  const shiftForgotten = shift !== null && isShiftForgotten(shift.openedAt, now);

  const messages = (
    <>
      <div aria-live="polite">
        {toast && (
          <div className="toast" key={toast.id} popover="manual" ref={showAbove}>
            {t(toast.key)}
            {toast.isError && <button type="button" onClick={() => setToast(null)}>{t("close")}</button>}
          </div>
        )}
      </div>
      {question && (
        <Modal title={question.title} onClose={() => question.answer(false)}>
          <p>{question.body}</p>
          <div className="actions">
            <button type="button" className={`button ${question.danger ? "danger" : ""}`} onClick={() => question.answer(true)}>{question.yes}</button>
            <button type="button" className="button primary" autoFocus onClick={() => question.answer(false)}>{question.no ?? t("cancel")}</button>
          </div>
        </Modal>
      )}
    </>
  );

  // Kept stable, so a message on screen does not redraw long lists.
  const app = useMemo<AppState | null>(() => business && {
    store, platform, business, setBusiness, shift, setShift, shiftForgotten, backUp, go: (next) => void go(next), t, notify, ask, setDirty, confirmLeave, language, theme,
    setLanguage: (value) => { setLanguage(value); remember("language", value); },
    setTheme: (value) => { setTheme(value); remember("theme", value); },
  }, [store, platform, business, shift, shiftForgotten, backUp, go, t, notify, ask, setDirty, confirmLeave, language, theme, remember]);

  if (!app) {
    const run = async (action: () => Promise<void>) => {
      if (setupSaving) return;
      setSetupSaving(true);
      try { await action(); } catch (error) { console.error(error); notify("error_save", true); } finally { setSetupSaving(false); }
    };
    return (
      <div className="shell setup">
        <main className="main">
          <div className="page">
            <div className="stack narrow">
              <h1>{t("setup_title")}</h1>
              <p className="muted">{t("setup_body")}</p>
              <BusinessForm store={store} t={t} business={null} saving={setupSaving} run={run} onSaved={setBusiness} />
              <Restore platform={platform} t={t} language={language} label={t("restore_have")} />
            </div>
          </div>
        </main>
        {messages}
      </div>
    );
  }

  const View = VIEWS[screen];
  return (
    <AppProvider value={app}>
      <div className="shell">
        <nav className="nav" aria-label={t("nav_main")}>
          <span className="nav-brand">{t("app_name")}</span>
          {SCREENS.map(({ id, label }) => (
            <button key={id} type="button" aria-current={screen === id ? "page" : undefined} onClick={() => { if (id !== screen) void go(id); }}><Icon name={id} />{t(label)}</button>
          ))}
        </nav>
        <main className="main">
          <CrashGuard key={screen} t={t}><View /></CrashGuard>
        </main>
      </div>
      {messages}
    </AppProvider>
  );
}

class CrashGuard extends Component<{ t: Translate; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    const { t, children } = this.props;
    if (!this.state.failed) return children;
    return (
      <div className="empty" role="alert">
        <h1>{t("crash_title")}</h1><p>{t("crash_body")}</p>
        <button type="button" className="button primary" onClick={() => this.setState({ failed: false })}>{t("crash_action")}</button>
      </div>
    );
  }
}
