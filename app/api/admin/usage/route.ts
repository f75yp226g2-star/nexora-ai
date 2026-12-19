import { ok, route } from "@/lib/server/api";
import { asUser, many } from "@/lib/server/db";

export const GET = route({ auth: "admin" }, async ({ session }) => {
  const data = await asUser(session.user, async (tx) => ({
    byDay: await many(
      tx,
      `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::int AS requests,
              SUM(tokens_in)::bigint AS tokens_in, SUM(tokens_out)::bigint AS tokens_out, SUM(cost_usd)::numeric(14,6) AS cost
         FROM usage_events WHERE created_at > now() - interval '30 days'
        GROUP BY 1 ORDER BY 1 DESC`,
    ),
    byModel: await many(
      tx,
      `SELECT COALESCE(model_label, provider_type, kind) AS model, kind, count(*)::int AS requests,
              SUM(tokens_in)::bigint AS tokens_in, SUM(tokens_out)::bigint AS tokens_out, SUM(cost_usd)::numeric(14,6) AS cost,
              count(*) FILTER (WHERE NOT success)::int AS failures
         FROM usage_events WHERE created_at > now() - interval '30 days'
        GROUP BY 1, 2 ORDER BY cost DESC, requests DESC`,
    ),
    topUsers: await many(
      tx,
      `SELECT u.email, count(*)::int AS requests, SUM(e.tokens_in + e.tokens_out)::bigint AS tokens, SUM(e.cost_usd)::numeric(14,6) AS cost
         FROM usage_events e JOIN users u ON u.id = e.user_id
        WHERE e.created_at > now() - interval '30 days'
        GROUP BY u.email ORDER BY tokens DESC LIMIT 20`,
    ),
  }));
  return ok(data);
});
