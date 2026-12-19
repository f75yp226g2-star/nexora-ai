import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asSystem, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { hashPassword, verifyPassword } from "@/lib/server/crypto";
import { audit } from "@/lib/server/log";
import { isStrongPassword, passwordSchema } from "@/lib/validation";

const schema = z.object({ currentPassword: passwordSchema, newPassword: passwordSchema });

export const POST = route({ auth: "user", verified: false }, async ({ req, session, ip }) => {
  // Guests have no password or email; they keep their data only until they exit.
  if (session.user.isGuest) throw new AppError("guest_not_allowed", 403);
  await enforce(`pwchange:${session.user.id}`, 10, 3600);
  const input = await body(req, schema);
  if (!isStrongPassword(input.newPassword)) throw new AppError("weak_password");
  const row = await asSystem((tx) => one<{ password_hash: string }>(tx, "SELECT password_hash FROM users WHERE id = $1", [session.user.id]));
  if (!row || !(await verifyPassword(input.currentPassword, row.password_hash))) throw new AppError("wrong_password", 400);
  const hash = await hashPassword(input.newPassword);
  await asSystem(async (tx) => {
    await tx.query("UPDATE users SET password_hash = $2 WHERE id = $1", [session.user.id, hash]);
    await tx.query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [session.user.id, session.id]);
    await audit(tx, { actorId: session.user.id, action: "auth.password_changed", targetType: "user", targetId: session.user.id, ip });
  });
  return ok();
});
