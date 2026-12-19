import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { notFound } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";

const schema = z.object({
  messageId: z.string().uuid(),
  reason: z.enum(["harmful", "inaccurate", "spam", "privacy", "other"]),
  details: z.string().trim().max(2000).default(""),
});

/** A user reports an AI response. The excerpt is copied so moderators can review without blanket chat access. */
export const POST = route({ auth: "user" }, async ({ req, session }) => {
  await enforce(`report:${session.user.id}`, 20, 3600);
  const input = await body(req, schema);
  await asUser(session.user, async (tx) => {
    const m = await one<{ content: string }>(tx, "SELECT content FROM messages WHERE id = $1 AND role = 'assistant'", [input.messageId]);
    if (!m) throw notFound();
    await tx.query(
      `INSERT INTO abuse_reports (reporter_id, subject_user_id, message_id, source, reason, details, excerpt)
       VALUES ($1, $1, $2, 'user', $3, $4, $5)`,
      [session.user.id, input.messageId, input.reason, input.details, m.content.slice(0, 2000)],
    );
  });
  return ok();
});
