"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthShell } from "@/components/auth-shell";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Spinner } from "@/components/ui";
import { api } from "@/lib/client/api";

export function VerifyEmailClient({ email, verified, emailConfigured }: { email: string | null; verified: boolean; emailConfigured: boolean }) {
  const { t, te } = useI18n();
  const [state, setState] = useState<"pending" | "verifying" | "verified" | "error">(verified ? "verified" : "pending");
  const [error, setError] = useState<unknown>(null);
  const [resent, setResent] = useState(false);

  useEffect(() => {
    const m = location.hash.match(/token=([^&]+)/);
    if (!m) return;
    history.replaceState(null, "", location.pathname);
    setState("verifying");
    api("/api/auth/verify-email", { json: { token: decodeURIComponent(m[1]) } })
      .then(() => setState("verified"))
      .catch((e) => {
        setError(e);
        setState("error");
      });
  }, []);

  const resend = async () => {
    setError(null);
    try {
      const r = await api<{ emailDelivered?: boolean }>("/api/auth/resend-verification", { json: {} });
      if (r.emailDelivered === false) setError("internal");
      else setResent(true);
    } catch (e) {
      setError(e);
    }
  };

  return (
    <AuthShell title={t("auth.verifyTitle")}>
      <div className="space-y-4">
        {state === "verifying" && <p className="flex items-center gap-2 text-sm"><Spinner /> {t("auth.verifying")}</p>}
        {state === "verified" && (
          <>
            <Alert kind="success">{t("auth.verifySuccess")}</Alert>
            <a href={email ? "/chat" : "/login"} className="btn btn-primary w-full">{email ? t("auth.goToChat") : t("nav.signIn")}</a>
          </>
        )}
        {state === "error" && <Alert>{te(error)}</Alert>}
        {state === "pending" && email && (
          <>
            <p className="text-sm text-muted">{t("auth.verifyHelp", { email })}</p>
            {!emailConfigured && <Alert kind="warning">{t("auth.emailNotDelivered")}</Alert>}
            {resent && <Alert kind="success">{t("auth.verifySent")}</Alert>}
            {error != null && <Alert>{te(error)}</Alert>}
            {emailConfigured && <button className="btn w-full" onClick={resend}>{t("auth.resendVerification")}</button>}
          </>
        )}
        {state !== "verified" && !email && (
          <Link href="/login" className="btn w-full">{t("nav.signIn")}</Link>
        )}
      </div>
    </AuthShell>
  );
}
