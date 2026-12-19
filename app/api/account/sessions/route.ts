import { ok, route } from "@/lib/server/api";
import { asUser, many } from "@/lib/server/db";

export const GET = route({ auth: "user", verified: false }, async ({ session }) => {
  const rows = await asUser(session.user, (tx) =>
    many<{ id: string; ip: string | null; user_agent: string | null; created_at: Date; last_seen_at: Date }>(
      tx,
      "SELECT id, ip, user_agent, created_at, last_seen_at FROM sessions WHERE expires_at > now() AND NOT mfa_pending ORDER BY last_seen_at DESC",
    ),
  );
  // Session ids are hashes, but don't expose them; mark the current one instead.
  return ok({
    sessions: rows.map((r) => ({ current: r.id === session.id, ip: r.ip, userAgent: r.user_agent, createdAt: r.created_at, lastSeenAt: r.last_seen_at })),
  });
});

/** Signs out every other session of this user. */
export const DELETE = route({ auth: "user", verified: false }, async ({ session }) => {
  await asUser(session.user, (tx) => tx.query("DELETE FROM sessions WHERE id <> $1", [session.id]));
  return ok();
});
