import { body, ok, route } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { enforce } from "@/lib/server/rate-limit";
import { feedbackSchema, sanitizeDiagnostics, scrub } from "@/lib/feedback";

/**
 * In-app Feedback / Report issue. Signed-in users and guests can send it; the row belongs to
 * the sender (RLS) and staff can read it in Admin → Feedback.
 */
export const POST = route({ auth: "user" }, async ({ req, session }) => {
  await enforce(`feedback:${session.user.id}`, 10, 3600);
  const input = await body(req, feedbackSchema);
  const diagnostics = input.diagnostics ? sanitizeDiagnostics(input.diagnostics) : null;
  const row = await asUser(session.user, async (tx) => {
    // Only link a message / conversation the sender can actually see; otherwise drop the link.
    const conv = input.conversationId
      ? await one<{ id: string }>(tx, "SELECT id FROM conversations WHERE id = $1", [input.conversationId])
      : null;
    const msg = input.messageId
      ? await one<{ id: string; conversation_id: string }>(tx, "SELECT id, conversation_id FROM messages WHERE id = $1", [input.messageId])
      : null;
    return one<{ id: string }>(
      tx,
      `INSERT INTO feedback_reports (user_id, category, comment, tags, diagnostics, message_id, conversation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [session.user.id, input.category, scrub(input.comment), input.tags, diagnostics, msg?.id ?? null, conv?.id ?? msg?.conversation_id ?? null],
    );
  });
  return ok({ id: row!.id, ref: row!.id.slice(0, 8).toUpperCase() });
});
