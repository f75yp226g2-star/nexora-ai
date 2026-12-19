import "server-only";
import { asSystem } from "./db";
import { rateLimited } from "./errors";

/**
 * Fixed-window rate limiter stored in PostgreSQL, so limits hold across
 * multiple app instances. Returns the count in the current window.
 */
export async function hit(bucket: string, windowSeconds: number): Promise<{ count: number; retryAfter: number }> {
  return asSystem(async (tx) => {
    const r = await tx.query(
      `INSERT INTO rate_limits (bucket, window_start, count)
       VALUES ($1, to_timestamp(floor(extract(epoch FROM now()) / $2) * $2), 1)
       ON CONFLICT (bucket, window_start) DO UPDATE SET count = rate_limits.count + 1
       RETURNING count, ceil(extract(epoch FROM (window_start + make_interval(secs => $2) - now())))::int AS retry_after`,
      [bucket, windowSeconds],
    );
    if (Math.random() < 0.01) {
      await tx.query("DELETE FROM rate_limits WHERE window_start < now() - interval '2 days'");
    }
    return { count: r.rows[0].count as number, retryAfter: Math.max(1, r.rows[0].retry_after as number) };
  });
}

/** Throws a 429 AppError when the limit is exceeded. */
export async function enforce(bucket: string, limit: number, windowSeconds: number) {
  if (limit <= 0) return;
  const { count, retryAfter } = await hit(bucket, windowSeconds);
  if (count > limit) throw rateLimited(retryAfter);
}
