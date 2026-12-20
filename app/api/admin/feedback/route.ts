import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asUser, many } from "@/lib/server/db";
import { notFound } from "@/lib/server/errors";
import { audit } from "@/lib/server/log";

export const GET = route({ auth: "staff" }, async ({ session }) => {
  const feedback = await asUser(session.user, (tx) =>
    many(
      tx,
      `SELECT f.id, f.category, f.comment, f.tags, f.diagnostics, f.message_id, f.conversation_id, f.status, f.created_at,
              u.email AS user_email, u.is_guest
         FROM feedback_reports f JOIN users u ON u.id = f.user_id
        ORDER BY f.created_at DESC LIMIT 200`,
    ),
  );
  return ok({ feedback });
});

const patch = z.object({ id: z.string().uuid(), status: z.enum(["open", "resolved"]) });

export const PATCH = route({ auth: "staff" }, async ({ req, session, ip }) => {
  const input = await body(req, patch);
  await asUser(session.user, async (tx) => {
    const r = await tx.query("UPDATE feedback_reports SET status = $2 WHERE id = $1", [input.id, input.status]);
    if (!r.rowCount) throw notFound();
    await audit(tx, { actorId: session.user.id, action: "admin.feedback_status", targetType: "feedback", targetId: input.id, metadata: { status: input.status }, ip });
  });
  return ok();
});
