import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asSystem, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { decryptString, sha256 } from "@/lib/server/crypto";
import { verifyTotp } from "@/lib/server/totp";
import { env } from "@/lib/server/env";
import { audit } from "@/lib/server/log";

const schema = z.object({ code: z.string().trim().min(6).max(32) });

/** Second sign-in step: upgrades an mfa_pending session with a TOTP or recovery code. */
export const POST = route({ auth: "mfa_pending" }, async ({ req, session, ip }) => {
  await enforce(`mfa:${session.user.id}`, 6, 300);
  const { code } = await body(req, schema);
  const normalized = code.replace(/[\s-]/g, "");

  await asSystem(async (tx) => {
    const u = await one<{ mfa_secret_enc: string | null; mfa_recovery_hashes: string[] }>(
      tx, "SELECT mfa_secret_enc, mfa_recovery_hashes FROM users WHERE id = $1 FOR UPDATE", [session.user.id],
    );
    if (!u?.mfa_secret_enc) throw new AppError("invalid_mfa_code", 400);
    let usedRecovery = false;
    if (!verifyTotp(decryptString(u.mfa_secret_enc), normalized)) {
      const h = sha256(normalized.toLowerCase());
      if (!u.mfa_recovery_hashes.includes(h)) {
        await audit(tx, { actorId: session.user.id, action: "auth.mfa_failed", targetType: "user", targetId: session.user.id, ip });
        throw new AppError("invalid_mfa_code", 400);
      }
      usedRecovery = true;
      await tx.query("UPDATE users SET mfa_recovery_hashes = array_remove(mfa_recovery_hashes, $2) WHERE id = $1", [session.user.id, h]);
    }
    await tx.query(
      "UPDATE sessions SET mfa_pending = false, expires_at = now() + make_interval(days => $2) WHERE id = $1",
      [session.id, env().SESSION_TTL_DAYS],
    );
    await audit(tx, { actorId: session.user.id, action: usedRecovery ? "auth.login_recovery_code" : "auth.login", targetType: "user", targetId: session.user.id, ip });
  });
  return ok();
});
