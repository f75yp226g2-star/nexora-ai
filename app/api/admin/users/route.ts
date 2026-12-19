import { z } from "zod";
import { ok, route } from "@/lib/server/api";
import { asUser, many } from "@/lib/server/db";

const q = z.object({ q: z.string().trim().max(200).optional(), page: z.coerce.number().int().min(0).default(0) });

export const GET = route({ auth: "admin" }, async ({ req, session }) => {
  const { q: search, page } = q.parse(Object.fromEntries(req.nextUrl.searchParams));
  const like = search ? `%${search.replace(/[\\%_]/g, (c) => "\\" + c)}%` : null;
  const users = await asUser(session.user, (tx) =>
    many(
      tx,
      `SELECT u.id, u.email, u.display_name, u.role, u.status, u.email_verified_at IS NOT NULL AS verified, u.mfa_enabled,
              u.daily_token_limit, u.created_at, u.last_login_at,
              COALESCE((SELECT SUM(tokens_in + tokens_out) FROM usage_events e
                         WHERE e.user_id = u.id AND e.created_at > now() - interval '30 days'), 0)::bigint AS tokens_30d
         FROM users u
        WHERE $1::text IS NULL OR u.email ILIKE $1 OR u.display_name ILIKE $1
        ORDER BY u.created_at DESC LIMIT 50 OFFSET $2`,
      [like, page * 50],
    ),
  );
  return ok({ users });
});
