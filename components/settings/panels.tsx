"use client";

import { useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { Alert, Field, LanguageSelect, Spinner, Toggle } from "../ui";
import { Avatar, announceAvatar, removeAvatar, uploadAvatar } from "../avatar";
import { usePreferences } from "../preferences-provider";
import { api } from "@/lib/client/api";
import { leaveSession } from "@/lib/client/session";
import { TONES, type UserPreferences } from "@/lib/preferences";
import type { Bootstrap } from "@/lib/types";
import type { DictKey } from "@/lib/i18n/locales/en";

/** Small "Saved" / error line shared by the panels. */
function useStatus() {
  const { t, te } = useI18n();
  const [status, setStatus] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const done = (ok: boolean, err?: unknown) => setStatus(ok ? { kind: "success", text: t("common.saved") } : { kind: "error", text: te(err ?? "network") });
  return { status, done };
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; icon?: React.ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="space-y-1.5">
      <div className="text-sm font-medium">{label}</div>
      <div role="radiogroup" aria-label={label} className="grid gap-1 rounded-xl bg-soft p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm transition ${value === o.value ? "bg-elev font-medium shadow-sm" : "text-muted hover:text-fg"}`}
          >
            {o.icon}
            <span className="truncate">{o.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function AppearancePanel({ boot }: { boot: Bootstrap }) {
  const { t, te } = useI18n();
  const { prefs, update } = usePreferences();
  const [theme, setTheme] = useState(boot.user.theme);
  const { status, done } = useStatus();
  const chooseTheme = async (v: typeof theme) => {
    setTheme(v);
    document.documentElement.dataset.theme = v;
    document.cookie = `nexora_theme=${v}; path=/; max-age=${365 * 86400}; samesite=lax`;
    try {
      await api("/api/account", { method: "PATCH", json: { theme: v } });
      done(true);
    } catch (e) {
      done(false, e);
    }
  };
  const set = async (patch: Partial<UserPreferences>) => done(await update(patch));
  return (
    <div className="space-y-5">
      {status && <Alert kind={status.kind}>{status.text}</Alert>}
      <Segmented
        label={t("common.theme")}
        value={theme}
        onChange={chooseTheme}
        options={[
          { value: "light", label: t("settings.themeLight"), icon: <Icon.Sun size={16} /> },
          { value: "dark", label: t("settings.themeDark"), icon: <Icon.Moon size={16} /> },
          { value: "system", label: t("settings.themeSystem"), icon: <Icon.Settings size={16} /> },
        ]}
      />
      <Segmented
        label={t("settings.fontSize")}
        value={prefs.fontSize}
        onChange={(v) => set({ fontSize: v })}
        options={[
          { value: "sm", label: t("settings.fontSm") },
          { value: "md", label: t("settings.fontMd") },
          { value: "lg", label: t("settings.fontLg") },
        ]}
      />
      <Segmented
        label={t("settings.density")}
        value={prefs.density}
        onChange={(v) => set({ density: v })}
        options={[
          { value: "comfortable", label: t("settings.densityComfortable") },
          { value: "compact", label: t("settings.densityCompact") },
        ]}
      />
    </div>
  );
}

const TONE_KEYS: Record<(typeof TONES)[number], DictKey> = {
  default: "settings.toneDefault",
  concise: "settings.toneConcise",
  detailed: "settings.toneDetailed",
  friendly: "settings.toneFriendly",
  professional: "settings.toneProfessional",
};

export function ChatPanel({ boot }: { boot: Bootstrap }) {
  const { t, te } = useI18n();
  const { prefs, update } = usePreferences();
  const [instructions, setInstructions] = useState(boot.user.customInstructions);
  const { status, done } = useStatus();
  const set = async (patch: Partial<UserPreferences>) => done(await update(patch));
  const saveInstructions = async () => {
    try {
      await api("/api/account", { method: "PATCH", json: { customInstructions: instructions } });
      boot.user.customInstructions = instructions;
      done(true);
    } catch (e) {
      done(false, e);
    }
  };
  return (
    <div className="space-y-4">
      {status && <Alert kind={status.kind}>{status.text}</Alert>}
      <Toggle label={t("settings.streamResponses")} description={t("settings.streamResponsesHelp")} checked={prefs.streamResponses} onChange={(v) => set({ streamResponses: v })} />
      <Toggle label={t("settings.enterToSend")} description={t("settings.enterToSendHelp")} checked={prefs.enterToSend} onChange={(v) => set({ enterToSend: v })} />
      <Field label={t("settings.tone")} hint={t("settings.toneHelp")}>
        <select className="input" value={prefs.tone} onChange={(e) => set({ tone: e.target.value as UserPreferences["tone"] })}>
          {TONES.map((x) => <option key={x} value={x}>{t(TONE_KEYS[x])}</option>)}
        </select>
      </Field>
      <Field label={t("settings.customInstructions")} hint={t("settings.customInstructionsHelp")}>
        <textarea className="input bidi-plain min-h-28" dir="auto" maxLength={4000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      </Field>
      <div className="flex justify-end">
        <button type="button" className="btn btn-primary" disabled={instructions === boot.user.customInstructions} onClick={saveInstructions}>{t("common.save")}</button>
      </div>
    </div>
  );
}

export function AccountPanel({ boot }: { boot: Bootstrap }) {
  const { t, te } = useI18n();
  const [name, setName] = useState(boot.user.displayName);
  const { status, done } = useStatus();
  const save = async () => {
    try {
      await api("/api/account", { method: "PATCH", json: { displayName: name } });
      boot.user.displayName = name;
      done(true);
    } catch (e) {
      done(false, e);
    }
  };
  return (
    <div className="space-y-4">
      {status && <Alert kind={status.kind}>{status.text}</Alert>}
      <AvatarField boot={boot} onDone={done} />
      {!boot.user.isGuest && <Field label={t("auth.email")}><input className="input opacity-70" value={boot.user.email} readOnly dir="ltr" /></Field>}
      <Field label={t("auth.displayName")}>
        <div className="flex gap-2">
          <input className="input" dir="auto" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          <button type="button" className="btn btn-primary shrink-0" disabled={name === boot.user.displayName} onClick={save}>{t("common.save")}</button>
        </div>
      </Field>
      <Field label={t("common.language")} hint={t("settings.languageHelp")}><LanguageSelect signedIn className="!w-full" /></Field>
      <SessionActions isGuest={boot.user.isGuest} />
    </div>
  );
}

/** Switch account / sign out — or, for guests, create an account or exit guest mode. */
export function SessionActions({ isGuest }: { isGuest: boolean }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const leave = (to: string) => {
    setBusy(true);
    void leaveSession(isGuest, to);
  };
  return (
    <div className="space-y-2 border-t border-line pt-4">
      <div className="text-sm font-medium">{t("settings.session")}</div>
      {isGuest && <p className="text-xs text-muted">{t("guest.notice")}</p>}
      <div className="flex flex-wrap gap-2">
        {isGuest ? (
          <>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => leave("/register")}>{t("guest.createAccount")}</button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => leave("/")}>{t("guest.exit")}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn" disabled={busy} onClick={() => leave("/login")}>{t("nav.switchAccount")}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => leave("/")}>{t("nav.signOut")}</button>
          </>
        )}
      </div>
    </div>
  );
}

/** Profile picture: upload / change / remove; guests are told to sign in first. */
function AvatarField({ boot, onDone }: { boot: Bootstrap; onDone: (ok: boolean, e?: unknown) => void }) {
  const { t } = useI18n();
  const user = boot.user;
  const [url, setUrl] = useState(user.avatarUrl);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const apply = (next: string | null) => {
    user.avatarUrl = next;
    setUrl(next);
    announceAvatar(user.id, next);
  };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      apply(await uploadAvatar(file));
      onDone(true);
    } catch (e) {
      onDone(false, e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await removeAvatar();
      apply(null);
      onDone(true);
    } catch (e) {
      onDone(false, e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-4" data-testid="avatar-field">
      <Avatar user={{ ...user, avatarUrl: url }} size={64} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="text-sm font-medium">{t("settings.avatar")}</div>
        {user.isGuest ? (
          <p className="text-xs text-muted">{t("settings.avatarGuest")}</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()}>
                {busy ? <Spinner /> : null} {url ? t("settings.avatarChange") : t("settings.avatarUpload")}
              </button>
              {url && <button type="button" className="btn" disabled={busy} onClick={remove}>{t("settings.avatarRemove")}</button>}
            </div>
            <p className="text-xs text-muted">{t("settings.avatarHelp")}</p>
            <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label={t("settings.avatarUpload")}
              accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif" onChange={(e) => void pick(e.target.files?.[0])} />
          </>
        )}
      </div>
    </div>
  );
}
