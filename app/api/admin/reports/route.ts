import { z } from "zod";
import { ok, route } from "@/lib/server/api";
import { asUser, many } from "@/lib/server/db";

const q = z.object({ status: z.enum(["open", "resolved", "dismissed"]).default("open") });

/** Moderators and admins review reports. They see the reported excerpt only, not the full conversation. */
export const GET = route({ auth: "staff" }, async ({ req, session }) => {
  const { status } = q.parse(Object.fromEntries(req.nextUrl.searchParams));
  const reports = await asUser(session.user, (tx) =>
    many(
      tx,
      `SELECT r.id, r.source, r.reason, r.details, r.excerpt, r.status, r.resolution_note, r.created_at, r.resolved_at,
              r.subject_user_id, su.email AS subject_email, su.status AS subject_status, ru.email AS reporter_email
         FROM abuse_reports r
         LEFT JOIN users su ON su.id = r.subject_user_id
         LEFT JOIN users ru ON ru.id = r.reporter_id
        WHERE r.status = $1 ORDER BY r.created_at DESC LIMIT 200`,
      [status],
    ),
  );
  return ok({ reports });
});
