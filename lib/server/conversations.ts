import "server-only";
import { many, one, type Tx } from "./db";
import type { FileRec, HistoryMsg } from "./ai/context";
import { notFound } from "./errors";

export type MessageRow = {
  id: string; role: "user" | "assistant"; content: string; reasoning: string | null; attachments: string[];
  sources: { title: string; url: string }[]; model_label: string | null; status: string; error_code: string | null;
  tokens_in: number; tokens_out: number; created_at: Date;
};

export const FILE_COLS = "id, filename, kind, mime, extracted_text, storage_key, text_truncated";

export async function assertConversation(tx: Tx, id: string) {
  const c = await one<{ id: string; title: string }>(tx, "SELECT id, title FROM conversations WHERE id = $1", [id]);
  if (!c) throw notFound();
  return c;
}

/** Loads a conversation's messages with their files (RLS limits this to the owner). */
export async function loadHistory(tx: Tx, conversationId: string): Promise<{ rows: MessageRow[]; history: HistoryMsg[] }> {
  const rows = await many<MessageRow>(
    tx,
    `SELECT id, role, content, reasoning, attachments, sources, model_label, status, error_code, tokens_in, tokens_out, created_at
       FROM messages WHERE conversation_id = $1 ORDER BY created_at, id`,
    [conversationId],
  );
  const ids = [...new Set(rows.flatMap((r) => r.attachments))];
  const files = ids.length ? await many<FileRec>(tx, `SELECT ${FILE_COLS} FROM files WHERE id = ANY($1)`, [ids]) : [];
  const byId = new Map(files.map((f) => [f.id, f]));
  const history = rows
    .filter((r) => !(r.role === "assistant" && (r.status === "error" || r.status === "refused") && !r.content))
    .map((r) => ({
      role: r.role,
      content: r.content,
      files: r.attachments.map((a) => byId.get(a)).filter((f): f is FileRec => Boolean(f)),
    }));
  return { rows, history };
}

export function titleFrom(text: string, fallback: string) {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return fallback.slice(0, 80);
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}
