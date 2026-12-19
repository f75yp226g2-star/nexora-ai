import "server-only";
import crypto from "node:crypto";
import { asSystem, many, one } from "./db";
import { hashPassword, randomToken } from "./crypto";
import { deleteUserStorage } from "./files";
import { audit } from "./log";

/** Guest accounts get this daily token allowance (admins can change it per user). */
export const GUEST_DAILY_TOKENS = 50_000;
/** Guests idle for this long are removed with all their data. */
export const GUEST_IDLE_DAYS = 7;
export const GUEST_EMAIL_DOMAIN = "guest.nexora.invalid";

export const isGuestEmail = (email: string) => email.toLowerCase().endsWith(`@${GUEST_EMAIL_DOMAIN}`);

/**
 * Create a guest account: a real user row (so row-level security, quotas, export and
 * deletion behave as for everyone), with a random unusable password and no email.
 */
export async function createGuest(locale: string, ip: string): Promise<string> {
  // The password is random and never shown, so nobody can sign in to a guest with a password.
  const passwordHash = await hashPassword(randomToken(32));
  return asSystem(async (tx) => {
    const email = `guest-${crypto.randomUUID()}@${GUEST_EMAIL_DOMAIN}`;
    const row = await one<{ id: string }>(
      tx,
      `INSERT INTO users (email, password_hash, display_name, locale, email_verified_at, is_guest, daily_token_limit)
       VALUES ($1, $2, '', $3, now(), true, $4) RETURNING id`,
      [email, passwordHash, locale, GUEST_DAILY_TOKENS],
    );
    await audit(tx, { actorId: row!.id, action: "user.guest_created", targetType: "user", targetId: row!.id, ip });
    return row!.id;
  });
}

/** Delete one guest account and its stored files. Only ever touches guest rows. */
export async function deleteGuest(userId: string): Promise<boolean> {
  const deleted = await asSystem(async (tx) => {
    const r = await one<{ id: string }>(tx, "DELETE FROM users WHERE id = $1 AND is_guest RETURNING id", [userId]);
    return Boolean(r);
  });
  if (deleted) await deleteUserStorage(userId);
  return deleted;
}

/** Remove guests with no session activity for GUEST_IDLE_DAYS. Cheap; run opportunistically. */
export async function cleanupIdleGuests(limit = 50): Promise<number> {
  const ids = await asSystem((tx) =>
    many<{ id: string }>(
      tx,
      `DELETE FROM users u WHERE u.id IN (
         SELECT g.id FROM users g
          WHERE g.is_guest AND g.created_at < now() - make_interval(days => $1)
            AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = g.id AND s.last_seen_at > now() - make_interval(days => $1))
          LIMIT $2)
       RETURNING u.id`,
      [GUEST_IDLE_DAYS, limit],
    ),
  );
  await Promise.all(ids.map((r) => deleteUserStorage(r.id)));
  return ids.length;
}
