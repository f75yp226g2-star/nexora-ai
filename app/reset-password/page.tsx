"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthShell } from "@/components/auth-shell";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Field, Spinner } from "@/components/ui";
import { api } from "@/lib/client/api";
import { isStrongPassword } from "@/lib/validation";

export default function ResetPage() {
  const { t, te } = useI18n();
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    // The token is in the URL fragment so it never reaches server logs; remove it from the address bar.
    const m = location.hash.match(/token=([^&]+)/);
    setToken(m ? decodeURIComponent(m[1]) : "");
    history.replaceState(null, "", location.pathname);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStrongPassword(password)) return setError("weak_password");
    setState("busy");
    setError(null);
    try {
      await api("/api/auth/reset", { json: { token, password } });
      setState("done");
    } catch (err) {
      setError(err);
      setState("idle");
    }
  };

  return (
    <AuthShell title={t("auth.resetTitle")}>
      {state === "done" ? (
        <div className="space-y-4">
          <Alert kind="success">{t("auth.resetDone")}</Alert>
          <Link href="/login" className="btn btn-primary w-full">{t("nav.signIn")}</Link>
        </div>
      ) : token === "" ? (
        <Alert>{t("errors.invalid_token")}</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error != null && <Alert>{te(error)}</Alert>}
          <Field label={t("auth.newPassword")} hint={t("auth.passwordHint")}>
            <input className="input" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <button className="btn btn-primary w-full" disabled={state === "busy" || !password || !token}>
            {state === "busy" && <Spinner />} {t("auth.resetPassword")}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
