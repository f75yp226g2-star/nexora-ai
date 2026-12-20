import "server-only";
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";

export type ExportMessage = { role: "user" | "assistant"; content: string; created_at: Date | string; model_label?: string | null; sources?: { title: string; url: string }[] };

const RTL_RE = /[\u0590-\u08FF]/;

export function toMarkdown(title: string, messages: ExportMessage[], labels: { you: string; assistant: string; sources: string }): string {
  const parts = [`# ${title}`, ""];
  for (const m of messages) {
    const who = m.role === "user" ? labels.you : `${labels.assistant}${m.model_label ? ` (${m.model_label})` : ""}`;
    parts.push(`## ${who}`, "", m.content || "", "");
    if (m.sources?.length) {
      parts.push(`**${labels.sources}:**`, ...m.sources.map((s, i) => `${i + 1}. [${s.title.replace(/[[\]]/g, "")}](${s.url})`), "");
    }
  }
  return parts.join("\n");
}

/** Word export. Paragraph direction follows each paragraph's script, so Arabic/Hebrew/Persian render right-to-left. */
export async function toDocx(title: string, messages: ExportMessage[], labels: { you: string; assistant: string; sources: string }): Promise<Buffer> {
  const para = (text: string, opts: { bold?: boolean; heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel]; mono?: boolean } = {}) => {
    const rtl = RTL_RE.test(text);
    return new Paragraph({
      heading: opts.heading,
      bidirectional: rtl,
      alignment: rtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
      children: [new TextRun({ text, bold: opts.bold, rightToLeft: rtl, font: opts.mono ? "Consolas" : undefined })],
    });
  };
  const children: Paragraph[] = [para(title, { heading: HeadingLevel.TITLE })];
  for (const m of messages) {
    children.push(para(m.role === "user" ? labels.you : `${labels.assistant}${m.model_label ? ` (${m.model_label})` : ""}`, { heading: HeadingLevel.HEADING_2 }));
    let inCode = false;
    for (const line of (m.content || "").split("\n")) {
      if (line.trim().startsWith("```")) {
        inCode = !inCode;
        continue;
      }
      children.push(para(inCode ? line : line.replace(/^#{1,6}\s+/, ""), { mono: inCode, bold: !inCode && /^#{1,6}\s/.test(line) }));
    }
    if (m.sources?.length) {
      children.push(para(labels.sources, { bold: true }));
      m.sources.forEach((s, i) => children.push(para(`${i + 1}. ${s.title} — ${s.url}`)));
    }
  }
  const doc = new Document({ creator: "VEXORA AI", title, sections: [{ children }] });
  return Packer.toBuffer(doc);
}

export function safeFilename(title: string, ext: string) {
  const base = title.replace(/[\u0000-\u001F\u007F<>:"/\\|?*]/g, "_").trim().slice(0, 80) || "vexora-chat";
  return `${base}.${ext}`;
}
