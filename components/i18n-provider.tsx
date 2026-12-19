"use client";

import { createContext, useCallback, useContext, useMemo } from "react";
import type { Dict, DictKey } from "@/lib/i18n/locales/en";
import { dirOf, LOCALE_BCP47, type Locale } from "@/lib/i18n/config";
import { ApiError } from "@/lib/client/api";

type Ctx = {
  locale: Locale;
  dir: "rtl" | "ltr";
  t: (key: DictKey, vars?: Record<string, string | number>) => string;
  /** Translate an error (ApiError or code) into the user's language. */
  te: (err: unknown) => string;
  fmtDate: (d: string | Date, opts?: Intl.DateTimeFormatOptions) => string;
  fmtNum: (n: number, opts?: Intl.NumberFormatOptions) => string;
};

const I18nContext = createContext<Ctx | null>(null);

export function I18nProvider({ locale, dict, children }: { locale: Locale; dict: Dict; children: React.ReactNode }) {
  const t = useCallback(
    (key: DictKey, vars?: Record<string, string | number>) => {
      const v = dict[key] ?? key;
      return vars ? v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : v;
    },
    [dict],
  );
  const te = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError) {
        const key = `errors.${err.code}` as DictKey;
        const vars = Object.fromEntries(Object.entries(err.extra).filter(([, v]) => typeof v === "string" || typeof v === "number")) as Record<string, string | number>;
        const msg = key in dict ? t(key, vars) : t("errors.internal");
        // Server errors carry a reference id that matches the server log line.
        return typeof err.extra.ref === "string" ? `${msg} (ref ${err.extra.ref})` : msg;
      }
      if (typeof err === "string") {
        const key = `errors.${err}` as DictKey;
        return key in dict ? t(key) : t("errors.internal");
      }
      return t("errors.internal");
    },
    [dict, t],
  );
  const value = useMemo<Ctx>(() => {
    const tag = LOCALE_BCP47[locale];
    return {
      locale,
      dir: dirOf(locale),
      t,
      te,
      fmtDate: (d, opts) => new Intl.DateTimeFormat(tag, opts ?? { dateStyle: "medium", timeStyle: "short" }).format(new Date(d)),
      fmtNum: (n, opts) => new Intl.NumberFormat(tag, opts).format(n),
    };
  }, [locale, t, te]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n outside I18nProvider");
  return ctx;
}
