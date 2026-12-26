import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import type { Action, Business, Module, User } from "@cruzventa/core";
import type { Shift, Store } from "@cruzventa/db";
import type { Language, MessageKey, Translate } from "./i18n/index.ts";
import type { Platform } from "./platform.ts";

export type Theme = "system" | "light" | "dark";

export type Screen = "home" | "reports" | "bills" | "customers" | "excel" | "promotions" | "expiry" | "print" | "orders" | "sell" | "products" | "stock" | "cash" | "sales" | "settings";

export interface Question {
  title: string;
  body: string;
  yes: string;
  no?: string;
  danger?: boolean;
}

export interface AppState {
  store: Store;
  platform: Platform;
  business: Business;
  setBusiness(business: Business): void;
  logo: string | null;
  setLogo(logo: string | null): void;
  /** Whether this business uses that part of the program. */
  uses(module: Module): boolean;
  /** The open shift. Without one nothing can be charged. */
  shift: Shift | null;
  setShift(shift: Shift | null): void;
  /** Open since another day. */
  shiftForgotten: boolean;
  /** Whether people write a PIN to come in. */
  pinOn: boolean;
  /** Who is using the program. Null with the PIN off. */
  user: User | null;
  /** Reads again who can do what, after changing it. */
  refreshAccess(): void;
  lock(): void;
  can(action: Action): boolean;
  /** Asks an owner for the PIN when the person cannot do it alone. */
  allow(action: Action): Promise<boolean>;
  /** With `view`, opens that part of the screen. */
  go(screen: Screen, view?: string): void;
  view: string | null;
  /** Makes an automatic copy without stopping anything; a failure is shown by itself. */
  backUp(reason: "daily" | "shift"): Promise<void>;
  language: Language;
  setLanguage(language: Language): void;
  theme: Theme;
  setTheme(theme: Theme): void;
  t: Translate;
  /** Errors stay until closed; good news goes away by itself. */
  notify(key: MessageKey, isError?: boolean): void;
  ask(question: Question): Promise<boolean>;
  /** Marks the open form as changed, so leaving it asks first. */
  setDirty(owner: string, dirty: boolean): void;
  confirmLeave(): Promise<boolean>;
}

/** What happens without touching the screen, like reading codes, also counts as using the program. */
export const STILL_HERE = "cruzventa-still-here";

const Context = createContext<AppState | null>(null);
export const AppProvider = ({ value, children }: { value: AppState; children: ReactNode }) => (
  <Context value={value}>{children}</Context>
);

export function useApp(): AppState {
  const app = useContext(Context);
  if (!app) throw new Error("AppProvider is missing");
  return app;
}

export function useDirty(owner: string, dirty: boolean): void {
  const { setDirty } = useApp();
  useEffect(() => {
    setDirty(owner, dirty);
    return () => setDirty(owner, false);
  }, [owner, dirty, setDirty]);
}

type BackHandler = () => void;
const backHandlers: Array<{ current: BackHandler }> = [];

/** Runs the newest open layer's handler. */
export function goBack(): boolean {
  const last = backHandlers.at(-1);
  last?.current();
  return last !== undefined;
}

export function useBack(active: boolean, handler: BackHandler): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return;
    const entry = { get current() { return ref.current; } };
    backHandlers.push(entry);
    return () => void backHandlers.splice(backHandlers.indexOf(entry), 1);
  }, [active]);
}
