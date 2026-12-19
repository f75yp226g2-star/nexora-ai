"use client";

import { useState } from "react";
import { AuthShell } from "@/components/auth-shell";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Field, Spinner } from "@/components/ui";
import { api } from "@/lib/client/api";

export default function MfaPage() {
  const { t, te } = useI18n();
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/mfa", { json: { code } });
      window.location.assign("/chat");
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const cancel = async () => {
    await api("/api/auth/logout", { json: {} }).catch(() => {});
    window.location.assign("/login");
  };

  return (
    <AuthShell title={t("auth.mfaTitle")}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted">{recovery ? t("auth.mfaRecoveryHelp") : t("auth.mfaHelp")}</p>
        {error != null && <Alert>{te(error)}</Alert>}
        <Field label={recovery ? t("auth.recoveryCode") : t("auth.mfaCode")}>
          <input
            className="input text-center text-lg tracking-widest"
            dir="ltr"
            autoFocus
            autoComplete="one-time-code"
            inputMode={recovery ? "text" : "numeric"}
            maxLength={recovery ? 32 : 6}
            value={code}
            onChange={(e) => setCode(recovery ? e.target.value : e.target.value.replace(/\D/g, ""))}
          />
        </Field>
        <button className="btn btn-primary w-full" disabled={busy || code.length < 6}>{busy && <Spinner />} {t("auth.verify")}</button>
        <div className="flex justify-between text-sm">
          <button type="button" className="text-accent hover:underline" onClick={() => { setRecovery(!recovery); setCode(""); }}>
            {recovery ? t("auth.useAuthenticator") : t("auth.useRecovery")}
          </button>
          <button type="button" className="text-muted hover:underline" onClick={cancel}>{t("common.cancel")}</button>
        </div>
      </form>
    </AuthShell>
  );
}
