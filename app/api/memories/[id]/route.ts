import { ok, route, uuid } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { notFound } from "@/lib/server/errors";

export const DELETE = route<{ id: string }>({ auth: "user" }, async ({ session, params }) => {
  const id = uuid.parse(params.id);
  const r = await asUser(session.user, (tx) => one(tx, "DELETE FROM memories WHERE id = $1 RETURNING id", [id]));
  if (!r) throw notFound();
  return ok();
});
