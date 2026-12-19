"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthShell } from "@/components/auth-shell";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Field, Spinner } from "@/components/ui";
import { api } from "@/lib/client/api";

export default function ForgotPage() {
  const { t, te } = useI18n();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState<unknown>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    setError(null);
    try {
      await api("/api/auth/forgot", { json: { email } });
      setState("sent");
    } catch (err) {
      setError(err);
      setState("idle");
    }
  };

  return (
    <AuthShell title={t("auth.forgotTitle")} footer={<Link className="text-accent hover:underline" href="/login">{t("common.back")}</Link>}>
      {state === "sent" ? (
        <Alert kind="success">{t("auth.resetSent")}</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-muted">{t("auth.forgotHelp")}</p>
          {error != null && <Alert>{te(error)}</Alert>}
          <Field label={t("auth.email")}>
            <input className="input" type="email" autoComplete="email" required dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <button className="btn btn-primary w-full" disabled={state === "busy" || !email}>
            {state === "busy" && <Spinner />} {t("auth.sendResetLink")}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
