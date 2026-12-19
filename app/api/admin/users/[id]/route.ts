import { z } from "zod";
import { body, ok, route, uuid } from "@/lib/server/api";
import { asSystem, asUser, one } from "@/lib/server/db";
import { AppError, notFound } from "@/lib/server/errors";
import { audit } from "@/lib/server/log";
import { deleteUserStorage } from "@/lib/server/files";

type P = { id: string };

const schema = z.object({
  role: z.enum(["user", "moderator", "admin"]).optional(),
  status: z.enum(["active", "suspended"]).optional(),
  verifyEmail: z.literal(true).optional(),
  dailyTokenLimit: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
});

export const PATCH = route<P>({ auth: "admin" }, async ({ req, session, params, ip }) => {
  const id = uuid.parse(params.id);
  const input = await body(req, schema);
  if (id === session.user.id && (input.role || input.status)) throw new AppError("cannot_modify_self");
  const row = await asUser(session.user, async (tx) => {
    const r = await one(
      tx,
      `UPDATE users SET
         role = COALESCE($2, role),
         status = COALESCE($3, status),
         email_verified_at = CASE WHEN $4 THEN COALESCE(email_verified_at, now()) ELSE email_verified_at END,
         daily_token_limit = CASE WHEN $5 THEN $6::int ELSE daily_token_limit END
       WHERE id = $1 RETURNING id, role, status, email_verified_at IS NOT NULL AS verified, daily_token_limit`,
      [id, input.role ?? null, input.status ?? null, input.verifyEmail === true, input.dailyTokenLimit !== undefined, input.dailyTokenLimit ?? null],
    );
    if (!r) throw notFound();
    await audit(tx, { actorId: session.user.id, action: "admin.user_updated", targetType: "user", targetId: id, metadata: input, ip });
    return r;
  });
  // Suspension ends the user's active sessions immediately (sessions are system-managed).
  if (input.status === "suspended") await asSystem((tx) => tx.query("DELETE FROM sessions WHERE user_id = $1", [id]));
  return ok({ user: row });
});

export const DELETE = route<P>({ auth: "admin" }, async ({ session, params, ip }) => {
  const id = uuid.parse(params.id);
  if (id === session.user.id) throw new AppError("cannot_modify_self");
  await asUser(session.user, async (tx) => {
    const r = await one<{ email: string }>(tx, "DELETE FROM users WHERE id = $1 RETURNING email", [id]);
    if (!r) throw notFound();
    await audit(tx, { actorId: session.user.id, action: "admin.user_deleted", targetType: "user", targetId: id, ip });
  });
  await deleteUserStorage(id);
  return ok();
});
