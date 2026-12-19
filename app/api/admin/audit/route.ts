import { z } from "zod";
import { ok, route } from "@/lib/server/api";
import { asUser, many } from "@/lib/server/db";

const q = z.object({ before: z.coerce.number().int().positive().optional() });

export const GET = route({ auth: "admin" }, async ({ req, session }) => {
  const { before } = q.parse(Object.fromEntries(req.nextUrl.searchParams));
  const entries = await asUser(session.user, (tx) =>
    many(
      tx,
      `SELECT a.id, a.action, a.target_type, a.target_id, a.metadata, a.ip, a.created_at, u.email AS actor_email
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
        WHERE $1::bigint IS NULL OR a.id < $1
        ORDER BY a.id DESC LIMIT 100`,
      [before ?? null],
    ),
  );
  return ok({ entries });
});
