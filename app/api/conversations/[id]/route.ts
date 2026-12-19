import { z } from "zod";
import { body, ok, route, uuid } from "@/lib/server/api";
import { asUser, many, one } from "@/lib/server/db";
import { notFound } from "@/lib/server/errors";
import { deleteStored } from "@/lib/server/files";
import { loadHistory } from "@/lib/server/conversations";

type P = { id: string };

export const GET = route<P>({ auth: "user" }, async ({ session, params }) => {
  const id = uuid.parse(params.id);
  const data = await asUser(session.user, async (tx) => {
    const c = await one(tx, "SELECT id, title, archived, pinned, model_id, created_at, updated_at FROM conversations WHERE id = $1", [id]);
    if (!c) throw notFound();
    const { rows } = await loadHistory(tx, id);
    const fileIds = [...new Set(rows.flatMap((r) => r.attachments))];
    const files = fileIds.length
      ? await many(tx, "SELECT id, filename, mime, kind, size_bytes, scan_status, text_truncated FROM files WHERE id = ANY($1)", [fileIds])
      : [];
    const ids = rows.filter((r) => r.role === "assistant").map((r) => r.id);
    const feedback = ids.length
      ? await many<{ message_id: string; rating: number }>(tx, "SELECT message_id, rating FROM message_feedback WHERE message_id = ANY($1)", [ids])
      : [];
    return { conversation: c, messages: rows, files, feedback: Object.fromEntries(feedback.map((f) => [f.message_id, f.rating])) };
  });
  return ok(data);
});

const patch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  archived: z.boolean().optional(),
  pinned: z.boolean().optional(),
});

export const PATCH = route<P>({ auth: "user" }, async ({ req, session, params }) => {
  const id = uuid.parse(params.id);
  const input = await body(req, patch);
  const row = await asUser(session.user, (tx) =>
    one(
      tx,
      `UPDATE conversations SET title = COALESCE($2, title), archived = COALESCE($3, archived), pinned = COALESCE($4, pinned)
        WHERE id = $1 RETURNING id, title, archived, pinned, updated_at`,
      [id, input.title ?? null, input.archived ?? null, input.pinned ?? null],
    ),
  );
  if (!row) throw notFound();
  return ok({ conversation: row });
});

export const DELETE = route<P>({ auth: "user" }, async ({ session, params }) => {
  const id = uuid.parse(params.id);
  const keys = await asUser(session.user, async (tx) => {
    const files = await many<{ storage_key: string }>(tx, "DELETE FROM files WHERE conversation_id = $1 RETURNING storage_key", [id]);
    const c = await one(tx, "DELETE FROM conversations WHERE id = $1 RETURNING id", [id]);
    if (!c) throw notFound();
    return files.map((f) => f.storage_key);
  });
  await Promise.all(keys.map(deleteStored));
  return ok();
});
