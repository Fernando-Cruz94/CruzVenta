import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Business } from "@cruzventa/core";
import { SchemaError, Store } from "@cruzventa/db";
import { Icon, Modal } from "./components.tsx";
import { AppProvider, goBack, type AppState, type Question, type Theme } from "./context.tsx";
import { isLanguage, translator, type Language, type MessageKey, type Translate } from "./i18n/index.ts";
import type { Platform } from "./platform.ts";
import { BusinessForm } from "./screens/BusinessForm.tsx";
import { Products } from "./screens/Products.tsx";
import { Settings } from "./screens/Settings.tsx";

interface Loaded {
  store: Store;
  business: Business | null;
  language: Language;
  theme: Theme;
}

const isTheme = (value: string | null): value is Theme => value === "system" || value === "light" || value === "dark";

async function load(platform: Platform): Promise<Loaded> {
  const store = await Store.open(await platform.openDatabase());
  const [business, language, theme] = await Promise.all([
    store.getBusiness(), store.getPreference("language"), store.getPreference("theme"),
  ]);
  return { store, business, language: isLanguage(language) ? language : "es", theme: isTheme(theme) ? theme : "system" };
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
  if (failure) return <main className="empty" role="alert"><h1>{t("open_failed_title")}</h1><p>{t(failure)}</p></main>;
  if (!loaded) return <main className="empty muted">{t("loading")}</main>;
  return <Ready platform={platform} loaded={loaded} />;
}

type Screen = "products" | "settings";
const SCREENS: Array<{ id: Screen; label: MessageKey }> = [
  { id: "products", label: "nav_products" }, { id: "settings", label: "nav_settings" },
];

function Ready({ platform, loaded }: { platform: Platform; loaded: Loaded }) {
  const { store } = loaded;
  const [business, setBusiness] = useState(loaded.business);
  const [language, setLanguage] = useState(loaded.language);
  const [theme, setTheme] = useState(loaded.theme);
  const [screen, setScreen] = useState<Screen>("products");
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

  async function go(next: Screen) {
    if (next !== screen && (await confirmLeave())) setScreen(next);
  }

  const messages = (
    <>
      <div aria-live="polite">
        {toast && (
          <div className="toast" key={toast.id}>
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
    store, platform, business, setBusiness, t, notify, ask, setDirty, confirmLeave, language, theme,
    setLanguage: (value) => { setLanguage(value); remember("language", value); },
    setTheme: (value) => { setTheme(value); remember("theme", value); },
  }, [store, platform, business, t, notify, ask, setDirty, confirmLeave, language, theme, remember]);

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
            </div>
          </div>
        </main>
        {messages}
      </div>
    );
  }

  return (
    <AppProvider value={app}>
      <div className="shell">
        <nav className="nav" aria-label={t("nav_main")}>
          <span className="nav-brand">{t("app_name")}</span>
          {SCREENS.map(({ id, label }) => (
            <button key={id} type="button" aria-current={screen === id ? "page" : undefined} onClick={() => void go(id)}><Icon name={id} />{t(label)}</button>
          ))}
        </nav>
        <main className="main">
          <CrashGuard key={screen} t={t}>{screen === "products" ? <Products /> : <Settings />}</CrashGuard>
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
