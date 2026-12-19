import { notFound } from "next/navigation";
import { requirePageSession } from "@/lib/server/guards";
import { asUser, one } from "@/lib/server/db";
import { loadHistory } from "@/lib/server/conversations";
import { PrintView } from "./print-view";

/** Print-optimized conversation; the browser's "Save as PDF" produces a PDF with full script and RTL support. */
export default async function PrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requirePageSession();
  const data = await asUser(s.user, async (tx) => {
    const c = await one<{ title: string }>(tx, "SELECT title FROM conversations WHERE id = $1", [id]);
    if (!c) return null;
    const { rows } = await loadHistory(tx, id);
    return { title: c.title, messages: rows.filter((r) => r.content).map((r) => ({ id: r.id, role: r.role, content: r.content, model: r.model_label, sources: r.sources })) };
  });
  if (!data) notFound();
  return <PrintView title={data.title} messages={data.messages} />;
}
