"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { Emblem } from "../brand-mark";
import { Avatar } from "../avatar";
import { Alert, Field, Spinner } from "../ui";
import { AccountPanel, ChatPanel, Segmented } from "./panels";
import { DataTab, General, MemoryTab, Section, Security } from "./sections";
import { api } from "@/lib/client/api";
import { leaveSession } from "@/lib/client/session";
import { VOICE_LANG_KEY, voiceKey } from "@/lib/client/voice-prefs";
import type { VoiceConfig, VoiceLang } from "@/lib/client/voice-session";
import type { Bootstrap } from "@/lib/types";
import type { DictKey } from "@/lib/i18n/locales/en";

export type SettingsPage = "root" | "profile" | "general" | "personalization" | "memory" | "voice" | "safety" | "security" | "storage" | "data" | "about";

const TITLES: Record<Exclude<SettingsPage, "root">, DictKey> = {
  profile: "settings.profile",
  general: "settings.general",
  personalization: "settings.personalization",
  memory: "settings.memory",
  voice: "settings.voice",
  safety: "settings.safety",
  security: "settings.securityLogin",
  storage: "settings.storage",
  data: "settings.dataControls",
  about: "settings.about",
};

/**
 * Full-screen settings, laid out like the mobile apps: a grouped list of rows that open
 * sub-pages, and a separate sign-out card. Every row leads to a working setting.
 * Used as an overlay in the chat and as the whole /settings page.
 */
export function SettingsSheet({ boot, open, onClose, initialPage = "root" }: { boot: Bootstrap; open: boolean; onClose: () => void; initialPage?: SettingsPage }) {
  const { t } = useI18n();
  const [page, setPage] = useState<SettingsPage>(initialPage);
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const lead = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setPage(initialPage);
  }, [open, initialPage]);

  // Keep focus inside, lock the page behind, restore focus on close.
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    lead.current?.focus();
    body.current?.scrollTo({ top: 0 });
  }, [open, page]);

  const back = useCallback(() => setPage("root"), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // A dialog opened from a page (e.g. "Delete account") handles its own Escape.
      if (document.querySelectorAll("[role=dialog][aria-modal=true]").length > 1) return;
      if (e.key === "Escape") {
        e.preventDefault();
        if (page === "root") onClose();
        else back();
      }
      if (e.key === "Tab") {
        const f = Array.from(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled), [href], input:not(:disabled), select, textarea, [tabindex]:not([tabindex='-1'])") ?? []);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, page, onClose, back]);

  if (!open) return null;
  const title = page === "root" ? t("settings.title") : t(TITLES[page]);

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="settings-sheet" data-page={page} className="sheet-bg fixed inset-0 z-50 flex flex-col">
      <header className="grid shrink-0 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 px-3 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {page === "root" ? (
          <button ref={lead} type="button" className="sheet-round" onClick={onClose} aria-label={t("common.close")} title={t("common.close")}>
            <Icon.X size={20} />
          </button>
        ) : (
          <button ref={lead} type="button" className="sheet-round" onClick={back} aria-label={t("common.back")} title={t("common.back")}>
            <Icon.Chevron size={20} className="ltr:rotate-90 rtl:-rotate-90" />
          </button>
        )}
        <h1 id={titleId} className="truncate text-center text-[1.05rem] font-semibold">{title}</h1>
        {page === "root" ? (
          <button type="button" className="sheet-round" onClick={() => setPage("about")} aria-label={t("settings.about")} title={t("settings.about")}>
            <Icon.Info size={20} />
          </button>
        ) : (
          <span />
        )}
      </header>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-xl space-y-4 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2">
          {page === "root" && <Root boot={boot} go={setPage} />}
          {page === "profile" && <Section title={t("settings.profile")}><AccountPanel boot={boot} /></Section>}
          {page === "general" && <General boot={boot} />}
          {page === "personalization" && <Section title={t("settings.chat")}><ChatPanel boot={boot} /></Section>}
          {page === "memory" && <MemoryTab boot={boot} />}
          {page === "voice" && <VoicePage boot={boot} />}
          {page === "safety" && <SafetyPage />}
          {page === "security" && !boot.user.isGuest && <Security boot={boot} />}
          {page === "storage" && <StoragePage onData={() => setPage("data")} />}
          {page === "data" && <DataTab boot={boot} />}
          {page === "about" && <AboutPage />}
        </div>
      </div>
    </div>
  );
}

function Row({ icon, label, onClick, href, danger, testId }: { icon: React.ReactNode; label: string; onClick?: () => void; href?: string; danger?: boolean; testId?: string }) {
  const cls = `flex min-h-[3.25rem] w-full items-center gap-3.5 px-4 py-2.5 text-start text-[0.97rem] leading-snug transition active:bg-hover hover:bg-hover/60 disabled:opacity-60 ${danger ? "text-danger" : ""}`;
  const inner = (
    <>
      <span className={`shrink-0 ${danger ? "" : "text-fg/75"}`}>{icon}</span>
      <span className="min-w-0 flex-1 break-words">{label}</span>
      {!danger && <Icon.Chevron size={16} className="shrink-0 text-subtle ltr:-rotate-90 rtl:rotate-90" />}
    </>
  );
  return href ? (
    <a href={href} className={cls} data-testid={testId}>{inner}</a>
  ) : (
    <button type="button" className={cls} onClick={onClick} data-testid={testId}>{inner}</button>
  );
}

function Group({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    <div role="group" aria-label={label} className="divide-y divide-line/70 overflow-hidden rounded-2xl bg-elev shadow-sm ring-1 ring-line/60">
      {children}
    </div>
  );
}

function Root({ boot, go }: { boot: Bootstrap; go: (p: SettingsPage) => void }) {
  const { t } = useI18n();
  const user = boot.user;
  const [busy, setBusy] = useState(false);
  const leave = (to: string) => {
    if (busy) return;
    setBusy(true);
    void leaveSession(user.isGuest, to);
  };
  const name = user.isGuest ? t("guest.name") : user.displayName || user.email;
  return (
    <>
      <button type="button" onClick={() => go("profile")} data-testid="settings-profile"
        className="flex w-full items-center gap-3.5 rounded-2xl bg-elev px-4 py-3.5 text-start shadow-sm ring-1 ring-line/60 transition active:bg-hover hover:bg-hover/60">
        <Avatar user={user} size={48} initials={2} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold" dir="auto">{name}</span>
          <span className="block truncate text-sm text-muted" dir={user.isGuest ? undefined : "ltr"}>{user.isGuest ? t("guest.temporary") : user.email}</span>
        </span>
        <Icon.Chevron size={16} className="shrink-0 text-subtle ltr:-rotate-90 rtl:rotate-90" />
      </button>

      {user.isGuest && (
        <p className="rounded-2xl bg-elev px-4 py-3 text-sm leading-relaxed text-muted ring-1 ring-line/60" data-testid="guest-note">{t("guest.notice")}</p>
      )}

      <Group label={t("settings.title")}>
        <Row icon={<Icon.Settings size={20} />} label={t("settings.general")} onClick={() => go("general")} />
        <Row icon={<Icon.Sliders size={20} />} label={t("settings.personalization")} onClick={() => go("personalization")} />
        <Row icon={<Icon.Brain size={20} />} label={t("settings.memory")} onClick={() => go("memory")} />
        {boot.features.voice && <Row icon={<Icon.Speaker size={20} />} label={t("settings.voice")} onClick={() => go("voice")} />}
        <Row icon={<Icon.Heart size={20} />} label={t("settings.safety")} onClick={() => go("safety")} />
        {!user.isGuest && <Row icon={<Icon.Lock size={20} />} label={t("settings.securityLogin")} onClick={() => go("security")} />}
        <Row icon={<Icon.Drive size={20} />} label={t("settings.storage")} onClick={() => go("storage")} />
        <Row icon={<Icon.Archive size={20} />} label={t("settings.dataControls")} onClick={() => go("data")} />
        {user.role !== "user" && <Row icon={<Icon.Shield size={20} />} label={t("nav.admin")} href={user.role === "admin" ? "/admin" : "/admin/reports"} />}
      </Group>

      <Group label={t("settings.session")}>
        {user.isGuest ? (
          <>
            <Row icon={<Icon.Sparkle size={20} />} label={t("guest.createAccount")} onClick={() => leave("/register")} />
            <Row icon={<Icon.User size={20} />} label={t("guest.signIn")} onClick={() => leave("/login")} />
            <Row icon={<Icon.Logout size={20} />} label={t("guest.exit")} onClick={() => leave("/")} danger testId="sign-out" />
          </>
        ) : (
          <>
            <Row icon={<Icon.User size={20} />} label={t("nav.switchAccount")} onClick={() => leave("/login")} />
            <Row icon={<Icon.Logout size={20} />} label={t("nav.signOut")} onClick={() => leave("/")} danger testId="sign-out" />
          </>
        )}
      </Group>
    </>
  );
}

/** Voice Mode's language and voice on this device; read when Voice Mode next opens. */
function VoicePage({ boot }: { boot: Bootstrap }) {
  const { t, te, locale } = useI18n();
  const [cfg, setCfg] = useState<VoiceConfig | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [lang, setLang] = useState<VoiceLang>(() => {
    const saved = typeof window === "undefined" ? null : localStorage.getItem(VOICE_LANG_KEY);
    return saved === "ar" || saved === "en" ? saved : locale === "ar" ? "ar" : "en";
  });
  const [voice, setVoice] = useState<string>("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api<VoiceConfig>("/api/voice/config").then(setCfg).catch((e) => setErr(te(e)));
  }, [te]);
  useEffect(() => setVoice(localStorage.getItem(voiceKey(lang)) ?? ""), [lang]);

  const chooseLang = (l: VoiceLang) => {
    localStorage.setItem(VOICE_LANG_KEY, l);
    setLang(l);
    setSaved(true);
  };
  const chooseVoice = (v: string) => {
    if (v) localStorage.setItem(voiceKey(lang), v);
    else localStorage.removeItem(voiceKey(lang));
    setVoice(v);
    setSaved(true);
  };

  if (!boot.features.voice) return <Section title={t("settings.voice")}><p className="text-sm text-muted">{t("settings.voiceUnavailable")}</p></Section>;
  return (
    <Section title={t("settings.voice")}>
      {err && <Alert>{err}</Alert>}
      {saved && <Alert kind="success">{t("common.saved")}</Alert>}
      <Segmented
        label={t("settings.voiceLanguage")}
        value={lang}
        onChange={chooseLang}
        options={[
          { value: "ar", label: "العربية" },
          { value: "en", label: "English" },
        ]}
      />
      {cfg === null && !err ? (
        <Spinner />
      ) : cfg && cfg.voices.length > 0 ? (
        <Field label={t("settings.voiceName")}>
          <select className="input" value={voice} onChange={(e) => chooseVoice(e.target.value)}>
            <option value="">{cfg.defaultVoice ? `${t("settings.voiceDefault")} (${cfg.defaultVoice})` : t("settings.voiceDefault")}</option>
            {cfg.voices.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </Field>
      ) : null}
      {cfg && <p className="text-sm text-muted" data-testid="voice-output">{cfg.tts === "server" ? t("settings.voiceOutputAI") : t("settings.voiceOutputDevice")}</p>}
      <p className="text-xs text-subtle">{t("settings.voiceHelp")}</p>
    </Section>
  );
}

function SafetyPage() {
  const { t } = useI18n();
  return (
    <>
      <Section title={t("settings.safetyModerationTitle")}><p className="text-sm leading-relaxed text-muted">{t("settings.safetyModeration")}</p></Section>
      <Section title={t("settings.safetyReportTitle")}><p className="text-sm leading-relaxed text-muted">{t("settings.safetyReport")}</p></Section>
      <Section title={t("settings.safetyWellbeingTitle")}><p className="text-sm leading-relaxed text-muted">{t("settings.safetyWellbeing")}</p></Section>
      <Group>
        <Row icon={<Icon.Shield size={20} />} label={t("nav.privacy")} href="/privacy" />
        <Row icon={<Icon.File size={20} />} label={t("nav.terms")} href="/terms" />
      </Group>
    </>
  );
}

/** What this browser keeps for VEXORA (preferences, drafts, offline cache), with a real clear button. */
function StoragePage({ onData }: { onData: () => void }) {
  const { t, locale } = useI18n();
  const [used, setUsed] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [cleared, setCleared] = useState(false);

  const measure = useCallback(async () => {
    let bytes = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith("nexora")) bytes += (k.length + (localStorage.getItem(k)?.length ?? 0)) * 2;
    }
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.usage) bytes = Math.max(bytes, est.usage);
    } catch {
      /* not available */
    }
    setUsed(bytes);
  }, []);
  useEffect(() => void measure(), [measure]);

  const clear = async () => {
    setBusy(true);
    for (const k of Object.keys(localStorage)) if (k.startsWith("nexora")) localStorage.removeItem(k);
    if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k);
    await measure();
    setBusy(false);
    setCleared(true);
  };

  const fmt = (n: number) =>
    n >= 1024 * 1024
      ? new Intl.NumberFormat(locale, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 }).format(n / 1024 / 1024)
      : new Intl.NumberFormat(locale, { style: "unit", unit: "kilobyte", maximumFractionDigits: 0 }).format(Math.max(1, n / 1024));

  return (
    <>
      <Section title={t("settings.storageLocal")}>
        {cleared && <Alert kind="success">{t("settings.storageCleared")}</Alert>}
        <p className="text-sm text-muted">{t("settings.storageLocalHelp")}</p>
        <p className="text-2xl font-semibold tabular-nums" data-testid="storage-used">{used === null ? "…" : fmt(used)}</p>
        <button type="button" className="btn w-fit" disabled={busy} onClick={clear}>
          {busy ? <Spinner /> : <Icon.Trash size={16} />} {t("settings.storageClear")}
        </button>
      </Section>
      <Section title={t("settings.storageServer")}>
        <p className="text-sm text-muted">{t("settings.storageServerHelp")}</p>
        <button type="button" className="btn w-fit" onClick={onData}>{t("settings.dataControls")}</button>
      </Section>
    </>
  );
}

function AboutPage() {
  const { t } = useI18n();
  return (
    <>
      <div className="flex flex-col items-center gap-3 rounded-2xl bg-elev px-4 py-8 text-center shadow-sm ring-1 ring-line/60">
        <Emblem size={56} />
        <div className="text-xl font-semibold">{t("app.name")}</div>
        <p className="text-sm text-muted"><bdi>{t("app.tagline")}</bdi></p>
        <p className="text-xs text-subtle">{t("settings.aboutShortcut")}</p>
      </div>
      <Group>
        <Row icon={<Icon.Shield size={20} />} label={t("nav.privacy")} href="/privacy" />
        <Row icon={<Icon.File size={20} />} label={t("nav.terms")} href="/terms" />
      </Group>
    </>
  );
}
