/**
 * Integration tests against a real PostgreSQL database (nexora_test), connected
 * as the restricted runtime role exactly as the app is. They prove that row-level
 * security isolates users even if application code forgets a WHERE clause.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@/scripts/migrate";
import { asSystem, asUser, many, one, pool } from "@/lib/server/db";
import { hit } from "@/lib/server/rate-limit";
import { getSettings, saveSettings } from "@/lib/server/settings";

type U = { id: string; role: "user" | "moderator" | "admin" };
let alice: U, bob: U, admin: U;

async function mkUser(email: string, role: U["role"] = "user"): Promise<U> {
  return asSystem(async (tx) => (await one<U>(tx, "INSERT INTO users (email, password_hash, role) VALUES ($1, 'x', $2) RETURNING id, role", [email, role]))!);
}

beforeAll(async () => {
  await migrate(process.env.MIGRATION_DATABASE_URL!, process.env.APP_DB_ROLE!, () => {});
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  await owner.query("TRUNCATE users, providers, platform_settings, rate_limits, audit_logs, error_events, abuse_reports, usage_events, feedback_reports CASCADE");
  await owner.end();
  alice = await mkUser("alice@test.local");
  bob = await mkUser("bob@test.local");
  admin = await mkUser("root@test.local", "admin");
});

afterAll(async () => {
  await pool().end();
});

describe("migrations", () => {
  it("are idempotent", async () => {
    const logs: string[] = [];
    await migrate(process.env.MIGRATION_DATABASE_URL!, process.env.APP_DB_ROLE!, (m) => logs.push(m));
    expect(logs.filter((l) => l.startsWith("applied"))).toEqual([]);
  });
  it("runtime role cannot bypass RLS", async () => {
    const r = await asSystem((tx) => one<{ rolbypassrls: boolean; rolsuper: boolean }>(tx, "SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user"));
    expect(r).toEqual({ rolbypassrls: false, rolsuper: false });
  });
});

describe("row-level security", () => {
  it("isolates conversations, messages and memories between users", async () => {
    const conv = await asUser(alice, async (tx) => {
      const c = (await one<{ id: string }>(tx, "INSERT INTO conversations (user_id, title) VALUES ($1, 'secret') RETURNING id", [alice.id]))!;
      await tx.query("INSERT INTO messages (conversation_id, user_id, role, content) VALUES ($1, $2, 'user', 'my secret')", [c.id, alice.id]);
      await tx.query("INSERT INTO memories (user_id, content) VALUES ($1, 'alice fact')", [alice.id]);
      return c;
    });
    // Bob runs unfiltered queries: RLS must still hide Alice's rows.
    const seen = await asUser(bob, async (tx) => ({
      convs: await many(tx, "SELECT * FROM conversations"),
      msgs: await many(tx, "SELECT * FROM messages"),
      mems: await many(tx, "SELECT * FROM memories"),
      upd: (await tx.query("UPDATE conversations SET title = 'pwned' WHERE id = $1", [conv.id])).rowCount,
      del: (await tx.query("DELETE FROM messages")).rowCount,
    }));
    expect(seen).toEqual({ convs: [], msgs: [], mems: [], upd: 0, del: 0 });
    // Admins manage the platform but do not get to read private chats.
    expect(await asUser(admin, (tx) => many(tx, "SELECT * FROM messages"))).toEqual([]);
    expect(await asUser(alice, (tx) => many(tx, "SELECT title FROM conversations"))).toEqual([{ title: "secret" }]);
  });

  it("prevents inserting rows for another user or into another user's conversation", async () => {
    await expect(asUser(bob, (tx) => tx.query("INSERT INTO memories (user_id, content) VALUES ($1, 'x')", [alice.id]))).rejects.toThrow(/row-level security/);
    const aliceConv = await asUser(alice, (tx) => one<{ id: string }>(tx, "SELECT id FROM conversations LIMIT 1"));
    await expect(
      asUser(bob, (tx) => tx.query("INSERT INTO messages (conversation_id, user_id, role, content) VALUES ($1, $2, 'user', 'x')", [aliceConv!.id, bob.id])),
    ).rejects.toThrow();
  });

  it("anonymous context sees nothing private", async () => {
    const { withDb } = await import("@/lib/server/db");
    const rows = await withDb({}, async (tx) => ({
      users: await many(tx, "SELECT * FROM users"),
      sessions: await many(tx, "SELECT * FROM sessions"),
      providers: await many(tx, "SELECT * FROM providers"),
    }));
    expect(rows).toEqual({ users: [], sessions: [], providers: [] });
  });

  it("users cannot escalate their own role, status, verification or limits", async () => {
    await expect(asUser(alice, (tx) => tx.query("UPDATE users SET role = 'admin' WHERE id = $1", [alice.id]))).rejects.toThrow();
    await expect(asUser(alice, (tx) => tx.query("UPDATE users SET email_verified_at = now() WHERE id = $1", [alice.id]))).rejects.toThrow();
    await expect(asUser(alice, (tx) => tx.query("UPDATE users SET daily_token_limit = 0 WHERE id = $1", [alice.id]))).rejects.toThrow();
    // ...but can change their own preferences.
    await asUser(alice, (tx) => tx.query("UPDATE users SET locale = 'he' WHERE id = $1", [alice.id]));
    // ...and cannot touch anyone else's row.
    const r = await asUser(alice, (tx) => tx.query("UPDATE users SET locale = 'fr' WHERE id = $1", [bob.id]));
    expect(r.rowCount).toBe(0);
    // Admins can.
    await asUser(admin, (tx) => tx.query("UPDATE users SET status = 'suspended' WHERE id = $1", [bob.id]));
  });

  it("feedback reports: owner and staff read, nobody writes for someone else", async () => {
    await asUser(alice, (tx) => tx.query("INSERT INTO feedback_reports (user_id, category, comment) VALUES ($1, 'bug', 'mine')", [alice.id]));
    await expect(asUser(bob, (tx) => tx.query("INSERT INTO feedback_reports (user_id, category, comment) VALUES ($1, 'bug', 'forged')", [alice.id]))).rejects.toThrow(/row-level security/);
    expect(await asUser(bob, (tx) => many(tx, "SELECT comment FROM feedback_reports"))).toEqual([]);
    expect(await asUser(alice, (tx) => many(tx, "SELECT comment FROM feedback_reports"))).toEqual([{ comment: "mine" }]);
    expect(await asUser(admin, (tx) => many(tx, "SELECT comment FROM feedback_reports"))).toEqual([{ comment: "mine" }]);
    const r = await asUser(alice, (tx) => tx.query("UPDATE feedback_reports SET status = 'resolved'"));
    expect(r.rowCount).toBe(0);
  });

  it("provider API keys are visible only to admins", async () => {
    await asUser(admin, (tx) => tx.query("INSERT INTO providers (type, name, api_key_enc) VALUES ('openai', 'O', 'enc')"));
    expect(await asUser(alice, (tx) => many(tx, "SELECT * FROM providers"))).toEqual([]);
    await expect(asUser(alice, (tx) => tx.query("INSERT INTO providers (type, name) VALUES ('openai', 'evil')"))).rejects.toThrow();
    expect((await asUser(admin, (tx) => many(tx, "SELECT * FROM providers"))).length).toBe(1);
  });

  it("audit log is append-only even for admins", async () => {
    await asUser(admin, (tx) => tx.query("INSERT INTO audit_logs (actor_id, action) VALUES ($1, 'test.action')", [admin.id]));
    await expect(asUser(admin, (tx) => tx.query("DELETE FROM audit_logs"))).rejects.toThrow(/permission denied/);
    await expect(asUser(admin, (tx) => tx.query("UPDATE audit_logs SET action = 'x'"))).rejects.toThrow(/permission denied/);
    expect(await asUser(alice, (tx) => many(tx, "SELECT * FROM audit_logs"))).toEqual([]);
  });

  it("usage events cannot be forged by users", async () => {
    await expect(asUser(alice, (tx) => tx.query("INSERT INTO usage_events (user_id, kind, tokens_in) VALUES ($1, 'chat', 0)", [alice.id]))).rejects.toThrow();
  });
});

describe("platform services", () => {
  it("rate limiter counts within a window", async () => {
    const a = await hit("test:bucket", 60);
    const b = await hit("test:bucket", 60);
    expect(b.count).toBe(a.count + 1);
    expect(b.retryAfter).toBeGreaterThan(0);
  });
  it("settings default, then persist admin changes", async () => {
    const s = await getSettings();
    expect(s.features.registration_open).toBe(true);
    await asUser(admin, (tx) => saveSettings(tx, { ...s, features: { ...s.features, registration_open: false } }, admin.id));
    expect((await getSettings()).features.registration_open).toBe(false);
    await expect(asUser(alice, (tx) => saveSettings(tx, s, alice.id))).rejects.toThrow();
  });
});
