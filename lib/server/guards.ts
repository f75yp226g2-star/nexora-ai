import "server-only";
import { redirect } from "next/navigation";
import { currentSession, isEmailVerificationRequired } from "./auth";

/** Server-side page guard: redirects to the right step of the sign-in flow. */
export async function requirePageSession(opts: { verified?: boolean; role?: "staff" | "admin"; signedOut?: string } = {}) {
  const s = await currentSession();
  if (!s) redirect(opts.signedOut ?? "/login");
  if (s.mfaPending) redirect("/mfa");
  if ((opts.verified ?? true) && isEmailVerificationRequired() && !s.user.emailVerified) redirect("/verify-email");
  if (opts.role === "admin" && s.user.role !== "admin") redirect("/chat");
  if (opts.role === "staff" && !["admin", "moderator"].includes(s.user.role)) redirect("/chat");
  return s;
}
