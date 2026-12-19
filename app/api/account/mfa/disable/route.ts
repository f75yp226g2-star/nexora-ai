import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asSystem, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { verifyPassword } from "@/lib/server/crypto";
import { audit } from "@/lib/server/log";
import { passwordSchema } from "@/lib/validation";

const schema = z.object({ password: passwordSchema });

/** Turning off 2FA requires re-entering the password. */
export const POST = route({ auth: "user", verified: false }, async ({ req, session, ip }) => {
  await enforce(`mfa-disable:${session.user.id}`, 10, 3600);
  const { password } = await body(req, schema);
  await asSystem(async (tx) => {
    const u = await one<{ password_hash: string }>(tx, "SELECT password_hash FROM users WHERE id = $1", [session.user.id]);
    if (!u || !(await verifyPassword(password, u.password_hash))) throw new AppError("wrong_password");
    await tx.query("UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL, mfa_recovery_hashes = '{}' WHERE id = $1", [session.user.id]);
    await audit(tx, { actorId: session.user.id, action: "auth.mfa_disabled", targetType: "user", targetId: session.user.id, ip });
  });
  return ok();
});
