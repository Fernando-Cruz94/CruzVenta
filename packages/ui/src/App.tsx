import { Activity, Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isShiftForgotten, type Action, type Business, type User } from "@cruzventa/core";
import { BACKUP_AT, SchemaError, Store, type Shift } from "@cruzventa/db";
import { Icon, Modal, Segments } from "./components.tsx";
import { AppProvider, goBack, STILL_HERE, type AppState, type Question, type Screen, type Theme } from "./context.tsx";
import { CATALOGS, isLanguage, LANGUAGE_NAMES, translator, type Language, type MessageKey, type Translate } from "./i18n/index.ts";
import type { Platform } from "./platform.ts";
import { Bills } from "./screens/Bills.tsx";
import { BusinessForm } from "./screens/BusinessForm.tsx";
import { Restore } from "./screens/Backup.tsx";
import { Cash } from "./screens/Cash.tsx";
import { Customers } from "./screens/Customers.tsx";
import { Excel } from "./screens/Excel.tsx";
import { Expiry } from "./screens/Expiry.tsx";
import { Home } from "./screens/Home.tsx";
import { Inventory } from "./screens/Inventory.tsx";
import { Orders } from "./screens/Orders.tsx";
import { ApprovalDialog, LockScreen } from "./screens/Pin.tsx";
import { Print } from "./screens/Print.tsx";
import { Products } from "./screens/Products.tsx";
import { Promotions } from "./screens/Promotions.tsx";
import { Reports } from "./screens/Reports.tsx";
import { Sales } from "./screens/Sales.tsx";
import { Sell } from "./screens/Sell.tsx";
import { Settings } from "./screens/Settings.tsx";

interface Loaded {
  store: Store;
  business: Business | null;
  logo: string | null;
  shift: Shift | null;
  language: Language;
  theme: Theme;
}

const isTheme = (value: string | null): value is Theme => value === "system" || value === "light" || value === "dark";

/** Every step of opening is complete or never happened, so trying again is safe. */
async function openStore(platform: Platform, tries: number): Promise<Store> {
  try {
    return await Store.open(await platform.openDatabase());
  } catch (error) {
    // Waiting does not change data from a newer version.
    if (tries <= 1 || error instanceof SchemaError) throw error;
    console.warn(error);
    await new Promise((done) => setTimeout(done, 1000));
    return openStore(platform, tries - 1);
  }
}

async function load(platform: Platform): Promise<Loaded> {
  const store = await openStore(platform, platform.openTries ?? 1);
  const [business, logo, shift, language, theme] = await Promise.all([
    store.getBusiness(), store.getLogo(), store.cash.current(), store.getPreference("language"), store.getPreference("theme"),
  ]);
  return { store, business, logo, shift, language: isLanguage(language) ? language : "es", theme: isTheme(theme) ? theme : "system" };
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

/** These are opened from the start screen, so the menu fits on small screens. */
const FROM_HOME = ["reports", "bills", "customers", "excel", "promotions", "expiry", "print", "orders"] as const;
type FromHome = (typeof FROM_HOME)[number];
const isFromHome = (screen: Screen): screen is FromHome => (FROM_HOME as readonly string[]).includes(screen);
const SCREENS: Array<{ id: Exclude<Screen, FromHome>; label: MessageKey }> = [
  { id: "sell", label: "nav_sell" }, { id: "home", label: "nav_home" }, { id: "products", label: "nav_products" }, { id: "stock", label: "nav_stock" }, { id: "cash", label: "nav_cash" },
  { id: "sales", label: "nav_sales" }, { id: "settings", label: "nav_settings" },
];
const VIEWS: Record<Screen, () => ReactNode> = { home: Home, reports: Reports, bills: Bills, customers: Customers, excel: Excel, promotions: Promotions, expiry: Expiry, print: Print, orders: Orders, sell: Sell, products: Products, stock: Inventory, cash: Cash, sales: Sales, settings: Settings };

function Ready({ platform, loaded }: { platform: Platform; loaded: Loaded }) {
  const { store } = loaded;
  const [business, setBusiness] = useState(loaded.business);
  const [logo, setLogo] = useState(loaded.logo);
  const [shift, setShift] = useState(loaded.shift);
  const [now, setNow] = useState(() => new Date());
  const [language, setLanguage] = useState(loaded.language);
  const [theme, setTheme] = useState(loaded.theme);
  const [screen, setScreen] = useState<Screen>("sell");
  const [view, setView] = useState<string | null>(null);
  const [toast, setToast] = useState<{ key: MessageKey; isError: boolean; id: number } | null>(null);
  const [question, setQuestion] = useState<(Question & { answer(yes: boolean): void }) | null>(null);
  const [setupSaving, setSetupSaving] = useState(false);
  const [access, setAccess] = useState({ on: store.access.enabled, user: store.access.user, minutes: store.access.lockMinutes });
  /** The work on screen belongs to one person. It waits, hidden, until that person comes back. */
  const [session, setSession] = useState<{ owner: string | null; key: number }>({ owner: null, key: 0 });
  const [approval, setApproval] = useState<{ action: Action; answer(allowed: boolean): void } | null>(null);
  const locked = access.on && !access.user;
  const dirty = useRef(new Set<string>());
  const t = useMemo(() => translator(language), [language]);

  const notify = useCallback((key: MessageKey, isError = false) => setToast({ key, isError, id: Date.now() }), []);
  useEffect(() => {
    if (!toast || toast.isError) return;
    const timer = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const brand = business?.color ?? "navy";
  useEffect(() => { document.documentElement.dataset.brand = brand; }, [brand]);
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

  const go = useCallback(async (next: Screen, part?: string) => {
    if (!(await confirmLeave())) return;
    store.access.forget();
    setView(part ?? null);
    setScreen(next);
  }, [confirmLeave, store]);

  const refreshAccess = useCallback(() => {
    const { enabled, user, lockMinutes } = store.access;
    setAccess({ on: enabled, user, minutes: lockMinutes });
    if (user) setSession((old) => ({ ...old, owner: user.id }));
  }, [store]);
  const pending = useRef<Array<() => void>>([]);
  pending.current = [...(question ? [() => question.answer(false)] : []), ...(approval ? [() => approval.answer(false)] : [])];
  const lock = useCallback(() => {
    for (const refuse of pending.current) refuse();
    store.access.leave();
    refreshAccess();
  }, [store, refreshAccess]);
  function enter(user: User) {
    if (session.owner !== user.id) {
      setSession({ owner: user.id, key: session.key + 1 });
      setScreen("sell");
    }
    setToast(null);
    refreshAccess();
  }
  const allow = useCallback((action: Action) => {
    if (store.access.can(action)) return Promise.resolve(true);
    store.access.forget(action);
    return new Promise<boolean>((resolve) => {
      setApproval({ action, answer: (allowed) => { setApproval(null); resolve(allowed); } });
    });
  }, [store]);

  const { on: pinOn, user, minutes } = access;
  useEffect(() => {
    if (!user || !minutes) return;
    let last = Date.now();
    const check = () => { if (Date.now() - last >= minutes * 60_000) lock(); };
    // Coming back after a long time must lock before that same touch counts.
    const used = () => { check(); last = Date.now(); };
    const events = ["pointerdown", "keydown", "wheel", STILL_HERE];
    for (const name of events) window.addEventListener(name, used, { capture: true, passive: true });
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, 5000);
    return () => {
      for (const name of events) window.removeEventListener(name, used, { capture: true });
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [user, minutes, lock]);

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
      {approval && <ApprovalDialog key={approval.action} store={store} t={t} action={approval.action} onDone={approval.answer} />}
    </>
  );

  // Kept stable, so a message on screen does not redraw long lists.
  const app = useMemo<AppState | null>(() => business && {
    store, platform, business, setBusiness, logo, setLogo, uses: (module) => !business.modulesOff.includes(module) && (module !== "expiry" || !business.modulesOff.includes("stock")), shift, setShift, shiftForgotten, backUp,
    pinOn, user, refreshAccess, lock, can: (action) => store.access.can(action), allow, go: (next, part) => void go(next, part), view, t, notify, ask, setDirty, confirmLeave, language, theme,
    setLanguage: (value) => { setLanguage(value); remember("language", value); },
    setTheme: (value) => { setTheme(value); remember("theme", value); },
  }, [store, platform, business, logo, shift, shiftForgotten, backUp, pinOn, user, refreshAccess, lock, allow, go, view, t, notify, ask, setDirty, confirmLeave, language, theme, remember]);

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
              <Segments label={t("language")} value={language} onPick={(value) => { setLanguage(value); remember("language", value); }}
                options={(Object.keys(CATALOGS) as Language[]).map((value) => ({ value, label: LANGUAGE_NAMES[value] }))} />
              <BusinessForm store={store} t={t} language={language} business={null} saving={setupSaving} run={run} onSaved={setBusiness} />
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
      {(!locked || session.owner !== null) && (
      <Activity key={session.key} mode={locked ? "hidden" : "visible"}>
      <div className={pinOn ? "shell people" : "shell"}>
        {pinOn && <WhoButton strip name={user?.name} label={t("user_switch")} onPick={lock} />}
        <nav className="nav" aria-label={t("nav_main")}>
          <span className="nav-brand">{logo ? <img className="logo" src={logo} alt={app.business.name} /> : t("app_name")}</span>
          {SCREENS.filter(({ id }) => id !== "stock" || app.uses("stock")).map(({ id, label }) => (
            <button key={id} type="button" aria-current={(isFromHome(screen) ? "home" : screen) === id ? "page" : undefined} onClick={() => { if (id !== screen) void go(id); }}><Icon name={id} />{t(label)}</button>
          ))}
          {pinOn && <WhoButton name={user?.name} label={t("user_switch")} onPick={lock} />}
        </nav>
        <main className="main">
          <CrashGuard key={screen} t={t}><View /></CrashGuard>
        </main>
      </div>
      </Activity>
      )}
      {locked && <LockScreen store={store} t={t} businessName={app.business.name} logo={logo} last={session.owner} onEnter={enter} />}
      {messages}
    </AppProvider>
  );
}

/** Beside the menu on wide screens and over the page on phones: only one of the two is seen. */
const WhoButton = ({ strip, name, label, onPick }: { strip?: boolean; name: string | undefined; label: string; onPick(): void }) => (
  <button type="button" className={strip ? "who strip" : "who"} title={label} aria-label={`${label}: ${name ?? ""}`} onClick={onPick}><Icon name="user" /><span>{name}</span></button>
);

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
