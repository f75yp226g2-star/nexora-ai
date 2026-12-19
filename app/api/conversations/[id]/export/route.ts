import { z } from "zod";
import { route, uuid } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { notFound } from "@/lib/server/errors";
import { loadHistory } from "@/lib/server/conversations";
import { safeFilename, toDocx, toMarkdown } from "@/lib/server/export";
import { getDictionary } from "@/lib/i18n";

export const runtime = "nodejs";
type P = { id: string };

const q = z.object({ format: z.enum(["md", "json", "docx"]), messageId: z.string().uuid().optional() });

/** Export a whole conversation, or a single message, as Markdown, JSON or Word. */
export const GET = route<P>({ auth: "user" }, async ({ req, session, params }) => {
  const id = uuid.parse(params.id);
  const { format, messageId } = q.parse(Object.fromEntries(req.nextUrl.searchParams));
  const { title, rows } = await asUser(session.user, async (tx) => {
    const c = await one<{ title: string }>(tx, "SELECT title FROM conversations WHERE id = $1", [id]);
    if (!c) throw notFound();
    return { title: c.title, rows: (await loadHistory(tx, id)).rows };
  });
  const messages = (messageId ? rows.filter((r) => r.id === messageId) : rows).filter((r) => r.content);
  if (!messages.length) throw notFound();
  const d = getDictionary(session.user.locale);
  const labels = { you: d["chat.you"], assistant: d["chat.assistant"], sources: d["chat.sources"] };
  const name = title || d["chat.untitled"];
  const disposition = (ext: string) => `attachment; filename*=UTF-8''${encodeURIComponent(safeFilename(name, ext))}`;

  if (format === "json") {
    const json = JSON.stringify({ title: name, exportedAt: new Date().toISOString(), messages: messages.map((m) => ({ role: m.role, content: m.content, model: m.model_label, sources: m.sources, createdAt: m.created_at })) }, null, 2);
    return new Response(json, { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": disposition("json") } });
  }
  if (format === "md") {
    return new Response(toMarkdown(name, messages, labels), { headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": disposition("md") } });
  }
  const buf = await toDocx(name, messages, labels);
  return new Response(new Uint8Array(buf), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Content-Disposition": disposition("docx") },
  });
});
