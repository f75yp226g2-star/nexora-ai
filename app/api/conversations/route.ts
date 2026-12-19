import { z } from "zod";
import { ok, route } from "@/lib/server/api";
import { asUser, many } from "@/lib/server/db";

const query = z.object({
  q: z.string().trim().max(200).optional(),
  archived: z.enum(["0", "1"]).default("0"),
});

/** Lists the user's conversations; `q` searches titles and message text (works for every script). */
export const GET = route({ auth: "user" }, async ({ req, session }) => {
  const { q, archived } = query.parse(Object.fromEntries(req.nextUrl.searchParams));
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%` : null;
  const rows = await asUser(session.user, (tx) =>
    many(
      tx,
      `SELECT c.id, c.title, c.archived, c.pinned, c.updated_at
         FROM conversations c
        WHERE c.archived = $1
          AND ($2::text IS NULL OR c.title ILIKE $2 OR EXISTS (
                SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content ILIKE $2))
        ORDER BY c.pinned DESC, c.updated_at DESC
        LIMIT 300`,
      [archived === "1", like],
    ),
  );
  return ok({ conversations: rows });
});
