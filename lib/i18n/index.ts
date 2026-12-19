import en, { type Dict, type DictKey } from "./locales/en";
import ar from "./locales/ar";
import he from "./locales/he";
import fr from "./locales/fr";
import es from "./locales/es";
import de from "./locales/de";
import zh from "./locales/zh";
import ja from "./locales/ja";
import ko from "./locales/ko";
import tr from "./locales/tr";
import ru from "./locales/ru";
import pt from "./locales/pt";
import hi from "./locales/hi";
import fa from "./locales/fa";
import { DEFAULT_LOCALE, isLocale, type Locale } from "./config";

export * from "./config";
export type { Dict, DictKey };

export const dictionaries: Record<Locale, Dict> = { en, ar, he, fr, es, de, zh, ja, ko, tr, ru, pt, hi, fa };

export function getDictionary(locale: string | null | undefined): Dict {
  return dictionaries[isLocale(locale) ? locale : DEFAULT_LOCALE];
}

export function format(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

export function translate(dict: Dict, key: DictKey | string, vars?: Record<string, string | number>): string {
  const value = (dict as Record<string, string>)[key] ?? (en as Record<string, string>)[key] ?? key;
  return format(value, vars);
}
