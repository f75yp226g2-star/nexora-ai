import "server-only";
import { env } from "./env";
import { asSystem, type Tx } from "./db";

type Level = "info" | "warn" | "error";

/** Structured JSON logs (stdout) — ship these to your log platform. Never log secrets or message content. */
export function log(level: Level, msg: string, data: Record<string, unknown> = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...data });
  if (level === "error") console.error(line);
  else console.log(line);
}

/** Records an error for the admin "System health" page and optional alert webhook. */
/** Short id shown to users with a server error so it can be matched to the log line. */
export function errorRef(): string {
  return Math.random().toString(36).slice(2, 10).toUpperCase();
}

/** Log an unexpected error (stdout, error_events, optional webhook). Returns its reference id. */
export async function captureError(source: string, err: unknown, context: Record<string, unknown> = {}): Promise<string> {
  const e = err instanceof Error ? err : new Error(String(err));
  const ref = typeof context.ref === "string" ? context.ref : errorRef();
  context = { ...context, ref };
  log("error", e.message, { source, ...context, stack: e.stack?.split("\n").slice(0, 6).join(" | ") });
  try {
    await asSystem((tx) =>
      tx.query("INSERT INTO error_events (source, message, stack, context) VALUES ($1, $2, $3, $4)", [
        source.slice(0, 100),
        e.message.slice(0, 2000),
        (e.stack ?? "").slice(0, 8000),
        JSON.stringify(context).slice(0, 8000),
      ]),
    );
  } catch {
    // The database may itself be the failure; stdout logging above still happened.
  }
  const hook = safeEnv()?.ERROR_WEBHOOK_URL;
  if (hook) {
    fetch(hook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: `[NEXORA AI] ${source}: ${e.message.slice(0, 500)}` }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
  return ref;
}

function safeEnv() {
  try {
    return env();
  } catch {
    return null;
  }
}

export async function audit(
  tx: Tx,
  entry: { actorId: string | null; action: string; targetType?: string; targetId?: string; metadata?: Record<string, unknown>; ip?: string },
) {
  await tx.query(
    "INSERT INTO audit_logs (actor_id, action, target_type, target_id, metadata, ip) VALUES ($1, $2, $3, $4, $5, $6)",
    [entry.actorId, entry.action, entry.targetType ?? null, entry.targetId ?? null, JSON.stringify(entry.metadata ?? {}), entry.ip ?? null],
  );
}
