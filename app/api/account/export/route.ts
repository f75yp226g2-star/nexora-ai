import { route } from "@/lib/server/api";
import { asUser, many, one } from "@/lib/server/db";
import { enforce } from "@/lib/server/rate-limit";

export const runtime = "nodejs";

/** Data portability: everything stored about the user, as JSON. File bytes are downloadable individually. */
export const GET = route({ auth: "user", verified: false }, async ({ session }) => {
  await enforce(`export:${session.user.id}`, 5, 3600);
  const data = await asUser(session.user, async (tx) => ({
    exportedAt: new Date().toISOString(),
    profile: await one(
      tx,
      `SELECT id, email, display_name, role, email_verified_at, mfa_enabled, locale, theme, memory_enabled, save_history,
              custom_instructions, created_at, last_login_at FROM users WHERE id = $1`,
      [session.user.id],
    ),
    conversations: await many(tx, "SELECT id, title, archived, pinned, created_at, updated_at FROM conversations ORDER BY created_at"),
    messages: await many(tx, "SELECT id, conversation_id, role, content, reasoning, attachments, sources, model_label, status, created_at FROM messages ORDER BY created_at"),
    files: await many(tx, "SELECT id, conversation_id, filename, mime, kind, size_bytes, sha256, created_at FROM files ORDER BY created_at"),
    memories: await many(tx, "SELECT content, created_at FROM memories ORDER BY created_at"),
    usage: await many(tx, "SELECT kind, model_label, tokens_in, tokens_out, created_at FROM usage_events WHERE user_id = $1 ORDER BY created_at", [session.user.id]),
    reports: await many(tx, "SELECT reason, details, status, created_at FROM abuse_reports WHERE reporter_id = $1", [session.user.id]),
    feedback: await many(tx, "SELECT category, comment, tags, diagnostics, status, created_at FROM feedback_reports WHERE user_id = $1 ORDER BY created_at", [session.user.id]),
  }));
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="vexora-export-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
});
