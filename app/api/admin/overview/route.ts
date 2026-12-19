import { ok, route } from "@/lib/server/api";
import { asUser, many, one } from "@/lib/server/db";
import { smtpConfigured } from "@/lib/server/env";
import { clamdPing } from "@/lib/server/files";
import { configuredSearchBackends } from "@/lib/server/ai/search";
import { isUsable, type ProviderRow } from "@/lib/server/ai/registry";
import { isEmailVerificationRequired } from "@/lib/server/auth";

export const GET = route({ auth: "admin" }, async ({ session }) => {
  let dbOk = true;
  const data = await asUser(session.user, async (tx) => {
    const stats = await one<Record<string, number>>(
      tx,
      `SELECT
         (SELECT count(*)::int FROM users) AS users,
         (SELECT count(DISTINCT user_id)::int FROM usage_events WHERE created_at > now() - interval '24 hours') AS active_today,
         (SELECT COALESCE(SUM(tokens_in + tokens_out), 0)::bigint FROM usage_events WHERE created_at >= date_trunc('day', now())) AS tokens_today,
         (SELECT COALESCE(SUM(cost_usd), 0)::numeric FROM usage_events WHERE created_at >= date_trunc('day', now())) AS cost_today,
         (SELECT count(*)::int FROM abuse_reports WHERE status = 'open') AS open_reports,
         (SELECT count(*)::int FROM error_events WHERE created_at > now() - interval '24 hours') AS errors_24h`,
    );
    const providers = await many<ProviderRow>(tx, "SELECT * FROM providers");
    return { stats, providers };
  }).catch(() => {
    dbOk = false;
    return null;
  });
  const scan = await clamdPing();
  return ok({
    stats: data?.stats ?? null,
    health: {
      database: dbOk,
      email: smtpConfigured(),
      emailVerificationRequired: isEmailVerificationRequired(),
      scan: scan === null ? "missing" : scan ? "ok" : "error",
      search: configuredSearchBackends(),
      providers: (data?.providers ?? []).filter(isUsable).map((p) => p.name),
    },
  });
});
