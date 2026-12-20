"use client";

import { useSearchParams } from "next/navigation";
import { PreferencesProvider } from "@/components/preferences-provider";
import { SettingsSheet, type SettingsPage } from "@/components/settings/settings-sheet";
import type { Bootstrap } from "@/lib/types";

const PAGES: SettingsPage[] = ["root", "profile", "general", "personalization", "memory", "voice", "safety", "security", "storage", "data", "about"];
/** Old tab names (?tab=…) still land on the matching page. */
const LEGACY: Record<string, SettingsPage> = { appearance: "general", chat: "personalization", data: "data", security: "security", memory: "memory", general: "general" };

/** /settings: the same full-screen settings sheet as in the chat; closing it returns to the chat. */
export function SettingsClient({ boot }: { boot: Bootstrap }) {
  const q = useSearchParams();
  const wanted = q.get("page") ?? q.get("tab") ?? "root";
  const page = (PAGES as string[]).includes(wanted) ? (wanted as SettingsPage) : LEGACY[wanted] ?? "root";
  return (
    <PreferencesProvider initial={boot.user.preferences}>
      <SettingsSheet boot={boot} open initialPage={page} onClose={() => window.location.assign("/chat")} />
    </PreferencesProvider>
  );
}
