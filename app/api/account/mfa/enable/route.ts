import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asSystem, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { decryptString, randomToken, sha256 } from "@/lib/server/crypto";
import { verifyTotp } from "@/lib/server/totp";
import { audit } from "@/lib/server/log";

const schema = z.object({ code: z.string().trim().regex(/^\d{6}$/) });

export const POST = route({ auth: "user", verified: false }, async ({ req, session, ip }) => {
  // Guests have no password or email; they keep their data only until they exit.
  if (session.user.isGuest) throw new AppError("guest_not_allowed", 403);
  await enforce(`mfa-enable:${session.user.id}`, 10, 600);
  const { code } = await body(req, schema);
  const codes = Array.from({ length: 10 }, () => randomToken(6).replace(/[^a-zA-Z0-9]/g, "x").slice(0, 8).toLowerCase());
  await asSystem(async (tx) => {
    const u = await one<{ mfa_secret_enc: string | null; mfa_enabled: boolean }>(tx, "SELECT mfa_secret_enc, mfa_enabled FROM users WHERE id = $1", [session.user.id]);
    if (!u?.mfa_secret_enc || u.mfa_enabled) throw new AppError("validation");
    if (!verifyTotp(decryptString(u.mfa_secret_enc), code)) throw new AppError("invalid_mfa_code");
    await tx.query("UPDATE users SET mfa_enabled = true, mfa_recovery_hashes = $2 WHERE id = $1", [session.user.id, codes.map((c) => sha256(c))]);
    await audit(tx, { actorId: session.user.id, action: "auth.mfa_enabled", targetType: "user", targetId: session.user.id, ip });
  });
  return ok({ recoveryCodes: codes });
});
