import QRCode from "qrcode";
import { ok, route } from "@/lib/server/api";
import { asSystem } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { encryptString } from "@/lib/server/crypto";
import { generateSecret, otpauthUri } from "@/lib/server/totp";

/** Starts TOTP enrollment: stores a new encrypted secret (inactive until a valid code confirms it). */
export const POST = route({ auth: "user", verified: false }, async ({ session }) => {
  // Guests have no password or email; they keep their data only until they exit.
  if (session.user.isGuest) throw new AppError("guest_not_allowed", 403);
  if (session.user.mfaEnabled) throw new AppError("validation");
  const secret = generateSecret();
  await asSystem((tx) => tx.query("UPDATE users SET mfa_secret_enc = $2 WHERE id = $1 AND NOT mfa_enabled", [session.user.id, encryptString(secret)]));
  const uri = otpauthUri(secret, session.user.email);
  const qr = await QRCode.toDataURL(uri, { margin: 1, width: 220 });
  return ok({ secret, uri, qr });
});
