import { z } from "zod";
import { body, ok, route, uuid } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";

const schema = z.object({
  /** 1 = helpful, -1 = not helpful, 0 = clear the rating. */
  rating: z.union([z.literal(1), z.literal(-1), z.literal(0)]),
  comment: z.string().trim().max(1000).optional().default(""),
});

/** Rate an assistant reply (thumbs up / down). Row-level security limits this to the owner's messages. */
export const POST = route<{ id: string }>({ auth: "user" }, async ({ req, params, session }) => {
  const id = uuid.parse(params.id);
  await enforce(`feedback:${session.user.id}`, 120, 3600);
  const input = await body(req, schema);
  const rating = await asUser(session.user, async (tx) => {
    const msg = await one<{ role: string }>(tx, "SELECT role FROM messages WHERE id = $1", [id]);
    if (!msg) throw new AppError("not_found", 404);
    if (msg.role !== "assistant") throw new AppError("validation");
    if (input.rating === 0) {
      await tx.query("DELETE FROM message_feedback WHERE message_id = $1", [id]);
      return 0;
    }
    await tx.query(
      `INSERT INTO message_feedback (message_id, user_id, rating, comment) VALUES ($1, $2, $3, $4)
       ON CONFLICT (message_id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, updated_at = now()`,
      [id, session.user.id, input.rating, input.comment],
    );
    return input.rating;
  });
  return ok({ rating });
});
