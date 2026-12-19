"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Icon, Logo } from "@/components/icons";
import { Alert, Dialog, Field, Spinner, Toggle } from "@/components/ui";
import { PreferencesProvider } from "@/components/preferences-provider";
import { AccountPanel, AppearancePanel, ChatPanel } from "@/components/settings/panels";
import { api } from "@/lib/client/api";
import { isStrongPassword } from "@/lib/validation";
import { leaveSession } from "@/lib/client/session";
import type { Bootstrap } from "@/lib/types";

type Tab = "general" | "appearance" | "chat" | "memory" | "security" | "data";

export function SettingsClient({ boot }: { boot: Bootstrap }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("general");
  const tabs: { id: Tab; label: string }[] = [
    { id: "general", label: t("settings.general") },
    { id: "appearance", label: t("settings.appearance") },
    { id: "chat", label: t("settings.chat") },
    { id: "memory", label: t("settings.memory") },
    ...(boot.user.isGuest ? [] : [{ id: "security" as const, label: t("settings.security") }]),
    { id: "data", label: t("settings.data") },
  ];
  return (
    <PreferencesProvider initial={boot.user.preferences}>
    <div className="min-h-full">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <Link href="/chat" className="icon-btn" aria-label={t("common.back")}><Icon.Chevron className="rotate-90 rtl:-rotate-90" /></Link>
        <Logo size={24} />
        <h1 className="text-lg font-semibold">{t("settings.title")}</h1>
      </header>
      <div className="mx-auto flex max-w-4xl flex-col gap-6 p-4 md:flex-row">
        <nav className="md:w-52" aria-label={t("settings.title")}>
          <ul className="flex gap-1 overflow-x-auto md:flex-col" role="tablist">
            {tabs.map((x) => (
              <li key={x.id}>
                <button
                  role="tab"
                  aria-selected={tab === x.id}
                  className={`w-full whitespace-nowrap rounded-lg px-3 py-2 text-start text-sm ${tab === x.id ? "bg-hover font-medium" : "text-muted hover:bg-soft"}`}
                  onClick={() => setTab(x.id)}
                >
                  {x.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" className="min-w-0 flex-1 space-y-6" role="tabpanel">
          {tab === "general" && <General boot={boot} />}
          {tab === "appearance" && <Section title={t("settings.appearance")}><AppearancePanel boot={boot} /></Section>}
          {tab === "chat" && <Section title={t("settings.chat")}><ChatPanel boot={boot} /></Section>}
          {tab === "memory" && <MemoryTab boot={boot} />}
          {tab === "security" && <Security boot={boot} />}
          {tab === "data" && <DataTab boot={boot} />}
        </main>
      </div>
    </div>
    </PreferencesProvider>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card p-5">
      <h2 className="mb-4 font-semibold">{title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function useSaver() {
  const { te } = useI18n();
  const [status, setStatus] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const save = useCallback(
    async (json: Record<string, unknown>, okText: string) => {
      try {
        await api("/api/account", { method: "PATCH", json });
        setStatus({ kind: "success", text: okText });
        return true;
      } catch (e) {
        setStatus({ kind: "error", text: te(e) });
        return false;
      }
    },
    [te],
  );
  return { status, save };
}

function General({ boot }: { boot: Bootstrap }) {
  const { t } = useI18n();
  const { status, save } = useSaver();
  const [model, setModel] = useState(boot.user.defaultModelId ?? "");
  const chatModels = boot.models.filter((m) => m.kind === "chat");
  const limit = boot.usage.dailyLimit;
  return (
    <>
      <Section title={t("settings.accountLanguage")}>
        <AccountPanel boot={boot} />
      </Section>
      <Section title={t("settings.defaultModel")}>
        {status && <Alert kind={status.kind}>{status.text}</Alert>}
        <div className="flex gap-2">
          <select className="input" aria-label={t("settings.defaultModel")} value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">{t("common.none")}</option>
            {chatModels.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.provider}</option>)}
          </select>
          <button className="btn btn-primary shrink-0" onClick={() => save({ defaultModelId: model || null }, t("common.saved"))}>{t("common.save")}</button>
        </div>
      </Section>
      <Section title={t("settings.usage")}>
        <p className="text-sm">
          {limit > 0 ? t("settings.tokensUsed", { used: boot.usage.usedToday.toLocaleString(), limit: limit.toLocaleString() }) : t("settings.tokensUsedUnlimited", { used: boot.usage.usedToday.toLocaleString() })}
        </p>
        {limit > 0 && (
          <div className="h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={boot.usage.usedToday}>
            <div className="h-full brand-gradient" style={{ width: `${Math.min(100, (boot.usage.usedToday / limit) * 100)}%` }} />
          </div>
        )}
      </Section>
    </>
  );
}

function MemoryTab({ boot }: { boot: Bootstrap }) {
  const { t, te, fmtDate } = useI18n();
  const { status, save } = useSaver();
  const [memoryEnabled, setMemoryEnabled] = useState(boot.user.memoryEnabled);
  const [saveHistory, setSaveHistory] = useState(boot.user.saveHistory);
  const [memories, setMemories] = useState<{ id: string; content: string; created_at: string }[] | null>(null);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<{ memories: { id: string; content: string; created_at: string }[] }>("/api/memories").then((r) => setMemories(r.memories)).catch((e) => setErr(te(e)));
  }, [te]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ memory: { id: string; content: string; created_at: string } }>("/api/memories", { json: { content: draft } });
      setMemories((m) => [r.memory, ...(m ?? [])]);
      setDraft("");
    } catch (x) {
      setErr(te(x));
    }
  };
  const remove = async (id: string) => {
    try {
      await api(`/api/memories/${id}`, { method: "DELETE" });
      setMemories((m) => (m ?? []).filter((x) => x.id !== id));
    } catch (x) {
      setErr(te(x));
    }
  };

  return (
    <>
      <Section title={t("settings.memory")}>
        {status && <Alert kind={status.kind}>{status.text}</Alert>}
        <Toggle label={t("settings.saveHistory")} description={t("settings.saveHistoryHelp")} checked={saveHistory} onChange={(v) => { setSaveHistory(v); void save({ saveHistory: v }, t("common.saved")); }} />
        <Toggle
          label={t("settings.memoryEnabled")}
          description={boot.features.memory ? t("settings.memoryHelp") : t("settings.memoryFeatureOff")}
          checked={memoryEnabled && boot.features.memory}
          disabled={!boot.features.memory}
          onChange={(v) => { setMemoryEnabled(v); void save({ memoryEnabled: v }, t("common.saved")); }}
        />
      </Section>
      <Section title={t("settings.memories")}>
        {err && <Alert>{err}</Alert>}
        <form onSubmit={add} className="flex gap-2">
          <input className="input" dir="auto" maxLength={1000} placeholder={t("settings.memoryPlaceholder")} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={t("settings.addMemory")} />
          <button className="btn btn-primary shrink-0" disabled={!draft.trim()}>{t("settings.addMemory")}</button>
        </form>
        {memories === null ? <Spinner /> : memories.length === 0 ? (
          <p className="text-sm text-muted">{t("settings.noMemories")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {memories.map((m) => (
              <li key={m.id} className="flex items-start gap-3 py-2">
                <div className="flex-1">
                  <p className="text-sm" dir="auto">{m.content}</p>
                  <p className="text-xs text-subtle">{fmtDate(m.created_at)}</p>
                </div>
                <button className="icon-btn" onClick={() => remove(m.id)} aria-label={`${t("common.delete")}: ${m.content}`}><Icon.Trash size={16} /></button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function Security({ boot }: { boot: Bootstrap }) {
  const { t, te, fmtDate } = useI18n();
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const [pwStatus, setPwStatus] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [mfaEnabled, setMfaEnabled] = useState(boot.user.mfaEnabled);
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [mfaErr, setMfaErr] = useState<string | null>(null);
  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePw, setDisablePw] = useState("");
  const [sessions, setSessions] = useState<{ current: boolean; ip: string | null; userAgent: string | null; lastSeenAt: string }[]>([]);

  const loadSessions = useCallback(() => {
    api<{ sessions: typeof sessions }>("/api/account/sessions").then((r) => setSessions(r.sessions)).catch(() => {});
  }, []);
  useEffect(loadSessions, [loadSessions]);

  const changePw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStrongPassword(pw.newPassword)) return setPwStatus({ kind: "error", text: t("errors.weak_password") });
    try {
      await api("/api/account/password", { json: pw });
      setPw({ currentPassword: "", newPassword: "" });
      setPwStatus({ kind: "success", text: t("settings.passwordChanged") });
      loadSessions();
    } catch (x) {
      setPwStatus({ kind: "error", text: te(x) });
    }
  };

  const startMfa = async () => {
    setMfaErr(null);
    try {
      setSetup(await api<{ secret: string; qr: string }>("/api/account/mfa/setup", { json: {} }));
    } catch (x) {
      setMfaErr(te(x));
    }
  };
  const enableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ recoveryCodes: string[] }>("/api/account/mfa/enable", { json: { code } });
      setRecovery(r.recoveryCodes);
      setMfaEnabled(true);
      setSetup(null);
      setCode("");
    } catch (x) {
      setMfaErr(te(x));
    }
  };
  const disableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/account/mfa/disable", { json: { password: disablePw } });
      setMfaEnabled(false);
      setDisableOpen(false);
      setDisablePw("");
    } catch (x) {
      setMfaErr(te(x));
      setDisableOpen(false);
    }
  };

  return (
    <>
      <Section title={t("settings.changePassword")}>
        {pwStatus && <Alert kind={pwStatus.kind}>{pwStatus.text}</Alert>}
        <form onSubmit={changePw} className="space-y-3">
          <Field label={t("settings.currentPassword")}><input className="input" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
          <Field label={t("auth.newPassword")} hint={t("auth.passwordHint")}><input className="input" type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
          <div className="flex justify-end"><button className="btn btn-primary" disabled={!pw.currentPassword || !pw.newPassword}>{t("common.save")}</button></div>
        </form>
      </Section>

      <Section title={t("settings.mfa")}>
        {mfaErr && <Alert>{mfaErr}</Alert>}
        <p className="text-sm text-muted">{mfaEnabled ? t("settings.mfaOn") : t("settings.mfaOff")}</p>
        {recovery && (
          <div className="space-y-2 rounded-xl border border-warning/50 bg-warning/10 p-3">
            <h3 className="font-medium">{t("settings.recoveryCodes")}</h3>
            <p className="text-xs">{t("settings.recoveryHelp")}</p>
            <ul className="grid grid-cols-2 gap-1 font-mono text-sm" dir="ltr">{recovery.map((c) => <li key={c}>{c}</li>)}</ul>
            <button className="btn text-xs" onClick={() => navigator.clipboard.writeText(recovery.join("\n"))}><Icon.Copy size={14} /> {t("common.copy")}</button>
          </div>
        )}
        {!mfaEnabled && !setup && <button className="btn btn-primary" onClick={startMfa}>{t("settings.mfaSetup")}</button>}
        {setup && (
          <form onSubmit={enableMfa} className="space-y-3">
            <p className="text-sm">{t("settings.mfaScan")}</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qr} alt="QR" width={200} height={200} className="rounded-lg bg-white p-2" />
            <code className="block break-all rounded-lg bg-soft p-2 text-xs" dir="ltr">{setup.secret}</code>
            <Field label={t("auth.mfaCode")}>
              <input className="input max-w-40 text-center tracking-widest" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            </Field>
            <button className="btn btn-primary" disabled={code.length !== 6}>{t("settings.mfaEnable")}</button>
          </form>
        )}
        {mfaEnabled && <button className="btn btn-danger" onClick={() => setDisableOpen(true)}>{t("settings.mfaDisable")}</button>}
        <Dialog open={disableOpen} onClose={() => setDisableOpen(false)} title={t("settings.mfaDisable")}>
          <form onSubmit={disableMfa} className="space-y-4">
            <Field label={t("auth.password")}><input className="input" type="password" autoComplete="current-password" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} /></Field>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn" onClick={() => setDisableOpen(false)}>{t("common.cancel")}</button>
              <button className="btn btn-danger" disabled={!disablePw}>{t("common.confirm")}</button>
            </div>
          </form>
        </Dialog>
      </Section>

      <Section title={t("settings.sessions")}>
        <ul className="divide-y divide-line">
          {sessions.map((s, i) => (
            <li key={i} className="py-2 text-sm">
              <div className="flex items-center gap-2">
                <span className="truncate" dir="ltr">{(s.userAgent ?? "").slice(0, 80) || "—"}</span>
                {s.current && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs text-accent">{t("settings.thisDevice")}</span>}
              </div>
              <div className="text-xs text-subtle"><span dir="ltr">{s.ip ?? ""}</span> · {t("settings.lastActive")}: {fmtDate(s.lastSeenAt)}</div>
            </li>
          ))}
        </ul>
        {sessions.length > 1 && (
          <button className="btn" onClick={async () => { await api("/api/account/sessions", { method: "DELETE" }).catch(() => {}); loadSessions(); }}>
            {t("settings.signOutOthers")}
          </button>
        )}
      </Section>
    </>
  );
}

function DataTab({ boot }: { boot: Bootstrap }) {
  const { t, te } = useI18n();
  const [open, setOpen] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const del = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/account/delete", { json: { confirmEmail, password } });
      window.location.assign("/");
    } catch (x) {
      setErr(te(x));
    }
  };
  return (
    <>
      <Section title={t("settings.exportData")}>
        <p className="text-sm text-muted">{t("settings.exportHelp")}</p>
        <a className="btn w-fit" href="/api/account/export"><Icon.Download size={16} /> {t("common.export")}</a>
      </Section>
      {boot.user.isGuest ? (
        <Section title={t("guest.exit")}>
          <p className="text-sm text-muted">{t("guest.exitHelp")}</p>
          <button className="btn btn-danger w-fit" onClick={() => void leaveSession(true, "/")}><Icon.Trash size={16} /> {t("guest.exit")}</button>
        </Section>
      ) : (
        <Section title={t("settings.deleteAccount")}>
          <p className="text-sm text-muted">{t("settings.deleteHelp")}</p>
          <button className="btn btn-danger w-fit" onClick={() => setOpen(true)}><Icon.Trash size={16} /> {t("settings.deleteAccount")}</button>
        </Section>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title={t("settings.deleteAccount")}>
        <form onSubmit={del} className="space-y-4">
          {err && <Alert>{err}</Alert>}
          <p className="text-sm">{t("settings.deleteHelp")}</p>
          <Field label={t("settings.deleteConfirm")}><input className="input" dir="ltr" value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} placeholder={boot.user.email} /></Field>
          <Field label={t("auth.password")}><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => setOpen(false)}>{t("common.cancel")}</button>
            <button className="btn btn-danger" disabled={confirmEmail.trim().toLowerCase() !== boot.user.email.toLowerCase() || !password}>{t("common.delete")}</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
