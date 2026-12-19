import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asSystem } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { hashPassword } from "@/lib/server/crypto";
import { consumeEmailToken } from "@/lib/server/users";
import { audit } from "@/lib/server/log";
import { isStrongPassword, passwordSchema } from "@/lib/validation";

const schema = z.object({ token: z.string().min(10).max(200), password: passwordSchema });

export const POST = route({ auth: "none" }, async ({ req, ip }) => {
  await enforce(`reset:ip:${ip}`, 20, 3600);
  const input = await body(req, schema);
  if (!isStrongPassword(input.password)) throw new AppError("weak_password");
  const hash = await hashPassword(input.password);
  await asSystem(async (tx) => {
    const userId = await consumeEmailToken(tx, input.token, "reset");
    if (!userId) throw new AppError("invalid_token", 400);
    // Receiving the email proves ownership of the address, so it also verifies it.
    await tx.query(
      `UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL,
              email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1`,
      [userId, hash],
    );
    await tx.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    await audit(tx, { actorId: userId, action: "auth.password_reset", targetType: "user", targetId: userId, ip });
  });
  return ok();
});
