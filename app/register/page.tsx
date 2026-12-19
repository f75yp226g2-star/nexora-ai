"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthShell } from "@/components/auth-shell";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Field, Spinner } from "@/components/ui";
import { api } from "@/lib/client/api";
import { isStrongPassword } from "@/lib/validation";

export default function RegisterPage() {
  const { t, te, locale } = useI18n();
  const [form, setForm] = useState({ displayName: "", email: "", password: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const strong = isStrongPassword(form.password);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!strong) return setError("weak_password");
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ verificationRequired: boolean; emailDelivered: boolean }>("/api/auth/register", { json: { ...form, locale } });
      window.location.assign(r.verificationRequired ? `/verify-email${r.emailDelivered ? "" : "?undelivered=1"}` : "/chat");
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={t("auth.registerTitle")}
      footer={<>{t("auth.haveAccount")} <Link className="text-accent hover:underline" href="/login">{t("nav.signIn")}</Link></>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error != null && <Alert>{te(error)}</Alert>}
        <Field label={`${t("auth.displayName")} (${t("common.optional")})`}>
          <input className="input" autoComplete="name" maxLength={80} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
        </Field>
        <Field label={t("auth.email")}>
          <input className="input" type="email" autoComplete="email" required dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label={t("auth.password")} hint={t("auth.passwordHint")}>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            aria-invalid={form.password.length > 0 && !strong}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </Field>
        <p className="text-xs text-muted">
          {t("auth.agree")} <Link className="text-accent hover:underline" href="/terms">{t("nav.terms")}</Link> · <Link className="text-accent hover:underline" href="/privacy">{t("nav.privacy")}</Link>
        </p>
        <button className="btn btn-primary w-full" disabled={busy || !form.email || !form.password}>
          {busy && <Spinner />} {t("nav.signUp")}
        </button>
      </form>
    </AuthShell>
  );
}
