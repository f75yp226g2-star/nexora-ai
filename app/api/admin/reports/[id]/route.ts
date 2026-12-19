import { z } from "zod";
import { body, ok, route, uuid } from "@/lib/server/api";
import { asSystem, asUser, one } from "@/lib/server/db";
import { AppError, notFound } from "@/lib/server/errors";
import { audit } from "@/lib/server/log";

const schema = z.object({
  status: z.enum(["resolved", "dismissed"]),
  note: z.string().trim().max(2000).default(""),
  suspendUser: z.boolean().default(false),
});

export const PATCH = route<{ id: string }>({ auth: "staff" }, async ({ req, session, params, ip }) => {
  const id = uuid.parse(params.id);
  const input = await body(req, schema);
  const subject = await asUser(session.user, async (tx) => {
    const r = await one<{ subject_user_id: string | null }>(
      tx,
      `UPDATE abuse_reports SET status = $2, resolution_note = $3, resolved_by = $4, resolved_at = now()
        WHERE id = $1 RETURNING subject_user_id`,
      [id, input.status, input.note, session.user.id],
    );
    if (!r) throw notFound();
    await audit(tx, { actorId: session.user.id, action: `report.${input.status}`, targetType: "report", targetId: id, metadata: { suspendUser: input.suspendUser }, ip });
    return r.subject_user_id;
  });
  if (input.suspendUser && subject) {
    if (subject === session.user.id) throw new AppError("cannot_modify_self");
    // Moderators may suspend regular users only; suspending staff requires an admin.
    await asSystem(async (tx) => {
      const target = await one<{ role: string }>(tx, "SELECT role FROM users WHERE id = $1", [subject]);
      if (!target) return;
      if (target.role !== "user" && session.user.role !== "admin") throw new AppError("forbidden", 403);
      await tx.query("UPDATE users SET status = 'suspended' WHERE id = $1", [subject]);
      await tx.query("DELETE FROM sessions WHERE user_id = $1", [subject]);
      await audit(tx, { actorId: session.user.id, action: "admin.user_suspended", targetType: "user", targetId: subject, metadata: { report: id }, ip });
    });
  }
  return ok();
});
