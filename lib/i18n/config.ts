export const LOCALES = ["en", "ar", "he", "fr", "es", "de", "zh", "ja", "ko", "tr", "ru", "pt", "hi", "fa"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const RTL_LOCALES: readonly Locale[] = ["ar", "he", "fa"];
export const LOCALE_COOKIE = "nexora_locale";

export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  ar: "العربية",
  he: "עברית",
  fr: "Français",
  es: "Español",
  de: "Deutsch",
  zh: "中文",
  ja: "日本語",
  ko: "한국어",
  tr: "Türkçe",
  ru: "Русский",
  pt: "Português",
  hi: "हिन्दी",
  fa: "فارسی",
};

/** BCP-47 tags for speech recognition/synthesis and Intl formatting. */
export const LOCALE_BCP47: Record<Locale, string> = {
  en: "en-US", ar: "ar-SA", he: "he-IL", fr: "fr-FR", es: "es-ES", de: "de-DE", zh: "zh-CN",
  ja: "ja-JP", ko: "ko-KR", tr: "tr-TR", ru: "ru-RU", pt: "pt-BR", hi: "hi-IN", fa: "fa-IR",
};

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && (LOCALES as readonly string[]).includes(v);
}

export function dirOf(locale: Locale): "rtl" | "ltr" {
  return RTL_LOCALES.includes(locale) ? "rtl" : "ltr";
}

/** Pick the best supported locale from an Accept-Language header. */
export function negotiateLocale(acceptLanguage: string | null | undefined): Locale {
  if (!acceptLanguage) return DEFAULT_LOCALE;
  const prefs = acceptLanguage
    .split(",")
    .map((part) => {
      const [tag, q] = part.trim().split(";q=");
      return { tag: tag.toLowerCase(), q: q ? Number(q) : 1 };
    })
    .filter((p) => p.tag && !Number.isNaN(p.q))
    .sort((a, b) => b.q - a.q);
  for (const { tag } of prefs) {
    const base = tag.split("-")[0];
    if (isLocale(base)) return base;
    if (base === "iw") return "he"; // legacy Hebrew tag
  }
  return DEFAULT_LOCALE;
}

/**
 * Lightweight script-based language detection for user text (used to pick the
 * speech-recognition/synthesis voice and as a hint to the model). Returns null
 * for Latin-script text, which needs more than script analysis.
 */
export function detectScriptLocale(text: string): Locale | null {
  const sample = text.slice(0, 500);
  const count = (re: RegExp) => (sample.match(re) ?? []).length;
  const kana = count(/[\u3040-\u30FF]/g);
  const scores: [Locale, number][] = [
    ["he", count(/[\u0590-\u05FF]/g)],
    ["ar", count(/[\u0600-\u06FF]/g)],
    ["ja", kana],
    ["ko", count(/[\uAC00-\uD7AF]/g)],
    ["zh", count(/[\u4E00-\u9FFF]/g)],
    ["ru", count(/[\u0400-\u04FF]/g)],
    ["hi", count(/[\u0900-\u097F]/g)],
  ];
  scores.sort((a, b) => b[1] - a[1]);
  const [best, score] = scores[0];
  if (score < 2) return null;
  // Japanese mixes kanji with kana; any meaningful kana means Japanese, not Chinese.
  if (best === "zh" && kana >= 2) return "ja";
  // Persian shares the Arabic block; Persian-only letters (پ چ ژ گ ک ی) decide.
  if (best === "ar" && count(/[پچژگکی]/g) >= 2) return "fa";
  return best;
}
