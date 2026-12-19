import "server-only";
import { asSystem, one } from "./db";
import { AppError } from "./errors";
import type { PlatformSettings } from "./settings";
import type { Role } from "./db";

export async function tokensUsedToday(userId: string): Promise<number> {
  const r = await asSystem((tx) =>
    one<{ total: number }>(
      tx,
      `SELECT COALESCE(SUM(tokens_in + tokens_out), 0) AS total FROM usage_events
        WHERE user_id = $1 AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
      [userId],
    ),
  );
  return Number(r?.total ?? 0);
}

/** Effective daily token limit: per-user override, else platform default. 0 = unlimited. */
export async function dailyLimit(userId: string, role: Role, settings: PlatformSettings): Promise<number> {
  const r = await asSystem((tx) => one<{ daily_token_limit: number | null }>(tx, "SELECT daily_token_limit FROM users WHERE id = $1", [userId]));
  if (r?.daily_token_limit != null) return r.daily_token_limit;
  if (role === "admin") return 0;
  return settings.limits.default_daily_tokens;
}

export async function assertWithinQuota(userId: string, role: Role, settings: PlatformSettings) {
  const limit = await dailyLimit(userId, role, settings);
  if (limit > 0 && (await tokensUsedToday(userId)) >= limit) throw new AppError("quota_exceeded", 429);
}

export async function assertImageQuota(userId: string, settings: PlatformSettings) {
  const r = await asSystem((tx) =>
    one<{ n: number }>(
      tx,
      `SELECT count(*)::int AS n FROM usage_events WHERE user_id = $1 AND kind = 'image' AND success
         AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
      [userId],
    ),
  );
  if ((r?.n ?? 0) >= settings.limits.daily_image_generations) throw new AppError("image_quota_exceeded", 429);
}

export async function recordUsage(e: {
  userId: string; modelId: string | null; modelLabel: string; providerType: string; kind: "chat" | "image" | "search" | "moderation";
  tokensIn: number; tokensOut: number; costUsd: number; success: boolean;
}) {
  await asSystem((tx) =>
    tx.query(
      `INSERT INTO usage_events (user_id, model_id, model_label, provider_type, kind, tokens_in, tokens_out, cost_usd, success)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [e.userId, e.modelId, e.modelLabel, e.providerType, e.kind, e.tokensIn, e.tokensOut, e.costUsd, e.success],
    ),
  );
}
