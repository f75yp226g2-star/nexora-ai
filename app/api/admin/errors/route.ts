import { ok, route } from "@/lib/server/api";
import { asUser, many } from "@/lib/server/db";
import { audit } from "@/lib/server/log";

export const GET = route({ auth: "admin" }, async ({ session }) => {
  const errors = await asUser(session.user, (tx) =>
    many(tx, "SELECT id, source, message, context, created_at FROM error_events ORDER BY id DESC LIMIT 200"),
  );
  return ok({ errors });
});

export const DELETE = route({ auth: "admin" }, async ({ session, ip }) => {
  await asUser(session.user, async (tx) => {
    await tx.query("DELETE FROM error_events");
    await audit(tx, { actorId: session.user.id, action: "admin.errors_cleared", ip });
  });
  return ok();
});
