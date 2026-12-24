import { en } from "./en.ts";
import { es, type Catalog, type MessageKey } from "./es.ts";

export type { MessageKey } from "./es.ts";
export const CATALOGS = { es, en } satisfies Record<string, Catalog>;
export type Language = keyof typeof CATALOGS;
export const LANGUAGE_NAMES: Record<Language, string> = { es: "Español", en: "English" };
export const isLanguage = (value: string | null): value is Language => value !== null && Object.hasOwn(CATALOGS, value);

export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

export const translator = (language: Language): Translate => (key, values = {}) =>
  CATALOGS[language][key].replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
