import { ok, route } from "@/lib/server/api";
import { enforce } from "@/lib/server/rate-limit";
import { issueEmailToken } from "@/lib/server/users";

export const POST = route({ auth: "user", verified: false }, async ({ session }) => {
  if (session.user.emailVerified) return ok({ ok: true, alreadyVerified: true });
  await enforce(`resend:${session.user.id}`, 3, 3600);
  const { delivered } = await issueEmailToken(session.user.id, session.user.email, session.user.locale, "verify");
  return ok({ ok: true, emailDelivered: delivered });
});
