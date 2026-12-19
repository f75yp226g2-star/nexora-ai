"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { api } from "@/lib/client/api";
import { DEFAULT_PREFERENCES, type UserPreferences } from "@/lib/preferences";

type Ctx = { prefs: UserPreferences; update: (patch: Partial<UserPreferences>) => Promise<boolean> };
const PreferencesContext = createContext<Ctx>({ prefs: DEFAULT_PREFERENCES, update: async () => false });

/** Applies the visual preferences to <html> so CSS can react (also set server-side in the layout to avoid a flash). */
export function applyPreferencesToDocument(p: UserPreferences) {
  const html = document.documentElement;
  html.dataset.font = p.fontSize;
  html.dataset.density = p.density;
}

export function PreferencesProvider({ initial, children }: { initial: UserPreferences; children: React.ReactNode }) {
  const [prefs, setPrefs] = useState(initial);
  const update = useCallback(async (patch: Partial<UserPreferences>) => {
    let next: UserPreferences = DEFAULT_PREFERENCES;
    setPrefs((cur) => (next = { ...cur, ...patch }));
    applyPreferencesToDocument(next);
    try {
      await api("/api/account", { method: "PATCH", json: { preferences: patch } });
      return true;
    } catch {
      return false;
    }
  }, []);
  return <PreferencesContext.Provider value={{ prefs, update }}>{children}</PreferencesContext.Provider>;
}

export const usePreferences = () => useContext(PreferencesContext);
