import "server-only";
import { asSystem, one, type Tx } from "./db";
import { env } from "./env";
import { randomToken, sha256 } from "./crypto";
import { sendActionEmail } from "./email";

/** Creates a single-use email token (verify: 24h, reset: 1h) and emails the link. */
export async function issueEmailToken(
  userId: string,
  email: string,
  locale: string,
  purpose: "verify" | "reset",
): Promise<{ delivered: boolean }> {
  const token = randomToken(32);
  await asSystem(async (tx) => {
    // Invalidate older unused tokens of the same purpose.
    await tx.query("DELETE FROM email_tokens WHERE user_id = $1 AND purpose = $2", [userId, purpose]);
    await tx.query(
      `INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at)
       VALUES ($1, $2, $3, now() + $4::interval)`,
      [sha256(token), userId, purpose, purpose === "verify" ? "24 hours" : "1 hour"],
    );
  });
  const path = purpose === "verify" ? "/verify-email" : "/reset-password";
  // The token travels in the URL fragment so it is not sent to servers in Referer headers or logs.
  const link = `${env().APP_URL}${path}#token=${encodeURIComponent(token)}`;
  return sendActionEmail({ to: email, locale, kind: purpose, link });
}

/** Consumes a token atomically; returns the user id, or null if invalid/expired/used. */
export async function consumeEmailToken(tx: Tx, token: string, purpose: "verify" | "reset"): Promise<string | null> {
  const row = await one<{ user_id: string }>(
    tx,
    `UPDATE email_tokens SET used_at = now()
      WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`,
    [sha256(token), purpose],
  );
  return row?.user_id ?? null;
}
