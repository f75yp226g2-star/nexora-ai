import { redirect } from "next/navigation";
import { currentSession } from "@/lib/server/auth";
import { smtpConfigured } from "@/lib/server/env";
import { VerifyEmailClient } from "./verify-client";

export default async function VerifyEmailPage() {
  const s = await currentSession();
  if (s?.mfaPending) redirect("/mfa");
  return <VerifyEmailClient email={s?.user.email ?? null} verified={s?.user.emailVerified ?? false} emailConfigured={smtpConfigured()} />;
}
