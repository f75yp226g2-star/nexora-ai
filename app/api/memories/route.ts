import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asUser, many, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";

export const GET = route({ auth: "user" }, async ({ session }) => {
  const rows = await asUser(session.user, (tx) => many(tx, "SELECT id, content, created_at FROM memories ORDER BY created_at DESC"));
  return ok({ memories: rows });
});

const schema = z.object({ content: z.string().trim().min(1).max(1000) });

export const POST = route({ auth: "user" }, async ({ req, session }) => {
  const { content } = await body(req, schema);
  const row = await asUser(session.user, async (tx) => {
    const n = await one<{ n: number }>(tx, "SELECT count(*)::int AS n FROM memories");
    if ((n?.n ?? 0) >= 100) throw new AppError("validation");
    return one(tx, "INSERT INTO memories (user_id, content) VALUES ($1, $2) RETURNING id, content, created_at", [session.user.id, content]);
  });
  return ok({ memory: row });
});
