import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import type { Business } from "@cruzventa/core";
import type { Shift, Store } from "@cruzventa/db";
import type { Language, MessageKey, Translate } from "./i18n/index.ts";
import type { Platform } from "./platform.ts";

export type Theme = "system" | "light" | "dark";

export type Screen = "sell" | "products" | "stock" | "cash" | "sales" | "settings";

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
  /** The open shift. Without one nothing can be charged. */
  shift: Shift | null;
  setShift(shift: Shift | null): void;
  /** Open since another day. */
  shiftForgotten: boolean;
  go(screen: Screen): void;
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
