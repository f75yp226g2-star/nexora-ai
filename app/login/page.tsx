"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthShell } from "@/components/auth-shell";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Field, Spinner } from "@/components/ui";
import { api } from "@/lib/client/api";

export default function LoginPage() {
  const { t, te } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ mfaRequired: boolean }>("/api/auth/login", { json: { email, password } });
      // Full navigation so the server re-renders with the session's language and theme.
      window.location.assign(r.mfaRequired ? "/mfa" : "/chat");
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={t("auth.loginTitle")}
      footer={<>{t("auth.noAccount")} <Link className="text-accent hover:underline" href="/register">{t("nav.signUp")}</Link></>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error != null && <Alert>{te(error)}</Alert>}
        <Field label={t("auth.email")}>
          <input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" />
        </Field>
        <Field label={t("auth.password")}>
          <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div className="text-end text-sm">
          <Link className="text-accent hover:underline" href="/forgot-password">{t("auth.forgotPassword")}</Link>
        </div>
        <button className="btn btn-primary w-full" disabled={busy || !email || !password}>
          {busy && <Spinner />} {t("nav.signIn")}
        </button>
      </form>
    </AuthShell>
  );
}
