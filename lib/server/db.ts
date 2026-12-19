import "server-only";
import pg from "pg";
import { env } from "./env";

// Return numeric/bigint columns as JS numbers (values here stay well within range).
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric
pg.types.setTypeParser(20, (v) => Number(v)); // int8

const globalForPg = globalThis as unknown as { __nexoraPool?: pg.Pool };

export function pool(): pg.Pool {
  if (!globalForPg.__nexoraPool) {
    globalForPg.__nexoraPool = new pg.Pool({
      connectionString: env().DATABASE_URL,
      max: 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    globalForPg.__nexoraPool.on("error", (e) => console.error(JSON.stringify({ level: "error", msg: "pg pool error", err: e.message })));
  }
  return globalForPg.__nexoraPool;
}

export type Role = "user" | "moderator" | "admin";

/**
 * Database access context. Row-level security policies read these values:
 *  - userId: rows owned by this user are visible
 *  - role:   staff roles unlock admin policies
 *  - system: trusted server code paths (auth, rate limiting, background work)
 */
export type DbContext = { userId?: string | null; role?: Role | null; system?: boolean };

export type Tx = pg.PoolClient;

/** Run fn inside a transaction with the given RLS context (transaction-local settings). */
export async function withDb<T>(ctx: DbContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true), set_config('app.system', $3, true)",
      [ctx.userId ?? "", ctx.role ?? "", ctx.system ? "on" : "off"],
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Trusted server-side context (bypasses per-user policies via app.system). Use sparingly. */
export const asSystem = <T>(fn: (tx: Tx) => Promise<T>) => withDb({ system: true }, fn);

export const asUser = <T>(user: { id: string; role: Role }, fn: (tx: Tx) => Promise<T>) =>
  withDb({ userId: user.id, role: user.role }, fn);

export async function one<T = Record<string, unknown>>(tx: Tx, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await tx.query(sql, params);
  return (r.rows[0] as T) ?? null;
}

export async function many<T = Record<string, unknown>>(tx: Tx, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await tx.query(sql, params);
  return r.rows as T[];
}
