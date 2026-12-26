import { useMemo } from "react";
import { BACKUP_AT } from "@cruzventa/db";
import { useApp, type AppState } from "./context.tsx";
import type { Language } from "./i18n/index.ts";

export function datesIn(language: Language) {
  const full = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });
  const day = new Intl.DateTimeFormat(language, { dateStyle: "medium" });
  return { dateTime: (iso: string) => full.format(new Date(iso)), day: (date: Date) => day.format(date) };
}
export function useDates() {
  const { language } = useApp();
  return useMemo(() => datesIn(language), [language]);
}

const two = (value: number) => String(value).padStart(2, "0");

/** Only what every disk accepts in a name. */
export const fileText = (text: string) => text.replace(/[^\p{L}\p{N} -]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40);

/** A name that says whose data it is and from when, with only what every disk accepts. */
export function copyName(app: Pick<AppState, "business" | "t">, now: Date): string {
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}`;
  const business = fileText(app.business.name);
  return `${app.t("backup_file", { business, date }).replace(/\s+/g, " ")}.cruzventa`;
}

/** Saves a copy where the person chooses. False when it was not saved; a failure is already explained. */
export async function saveCopy(app: AppState): Promise<boolean> {
  const { store, platform, notify } = app;
  try {
    const now = new Date();
    await store.setPreference(BACKUP_AT, now.toISOString());
    if (!(await platform.backups.save(copyName(app, now)))) return false;
  } catch (error) {
    console.error(error);
    notify("backup_save_failed", true);
    return false;
  }
  await store.setPreference("copied_at", new Date().toISOString());
  notify("backup_saved");
  return true;
}
