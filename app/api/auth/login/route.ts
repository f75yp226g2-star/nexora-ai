import { NextResponse } from "next/server";
import { z } from "zod";
import { body, route } from "@/lib/server/api";
import { asSystem, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { getDummyHash, verifyPassword } from "@/lib/server/crypto";
import { createSession, sessionCookie } from "@/lib/server/auth";
import { audit } from "@/lib/server/log";
import { emailSchema, passwordSchema } from "@/lib/validation";

const schema = z.object({ email: emailSchema, password: passwordSchema });

const MAX_FAILURES = 8;
const LOCK_MINUTES = 15;

export const POST = route({ auth: "none" }, async ({ req, ip }) => {
  await enforce(`login:ip:${ip}`, 30, 600);
  const input = await body(req, schema);
  await enforce(`login:email:${input.email}`, 15, 900);

  type U = { id: string; password_hash: string; status: string; mfa_enabled: boolean; locked_until: Date | null; failed_logins: number };
  const user = await asSystem((tx) =>
    one<U>(tx, "SELECT id, password_hash, status, mfa_enabled, locked_until, failed_logins FROM users WHERE lower(email) = $1", [input.email]),
  );

  // Always run a full hash comparison so response time doesn't reveal whether the account exists.
  const valid = await verifyPassword(input.password, user?.password_hash ?? (await getDummyHash()));
  if (!user) throw new AppError("invalid_credentials", 401);
  if (user.locked_until && new Date(user.locked_until) > new Date()) throw new AppError("account_locked", 429);

  if (!valid) {
    await asSystem(async (tx) => {
      const failures = user.failed_logins + 1;
      await tx.query(
        `UPDATE users SET failed_logins = $2,
           locked_until = CASE WHEN $2 >= $3 THEN now() + make_interval(mins => $4) ELSE locked_until END
         WHERE id = $1`,
        [user.id, failures, MAX_FAILURES, LOCK_MINUTES],
      );
      await audit(tx, { actorId: user.id, action: "auth.login_failed", targetType: "user", targetId: user.id, ip });
    });
    throw new AppError("invalid_credentials", 401);
  }
  if (user.status !== "active") throw new AppError("account_suspended", 403);

  await asSystem(async (tx) => {
    await tx.query("UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1", [user.id]);
    await audit(tx, { actorId: user.id, action: user.mfa_enabled ? "auth.password_ok_mfa_pending" : "auth.login", targetType: "user", targetId: user.id, ip });
  });

  const token = await createSession(user.id, { mfaPending: user.mfa_enabled, ip, userAgent: req.headers.get("user-agent") ?? "" });
  const res = NextResponse.json({ ok: true, mfaRequired: user.mfa_enabled });
  res.cookies.set(sessionCookie(token));
  return res;
});
