import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asSystem } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { consumeEmailToken } from "@/lib/server/users";
import { audit } from "@/lib/server/log";

const schema = z.object({ token: z.string().min(10).max(200) });

export const POST = route({ auth: "none" }, async ({ req, ip }) => {
  await enforce(`verify:ip:${ip}`, 30, 3600);
  const { token } = await body(req, schema);
  await asSystem(async (tx) => {
    const userId = await consumeEmailToken(tx, token, "verify");
    if (!userId) throw new AppError("invalid_token", 400);
    await tx.query("UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1", [userId]);
    await audit(tx, { actorId: userId, action: "user.email_verified", targetType: "user", targetId: userId, ip });
  });
  return ok();
});
