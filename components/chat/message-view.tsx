"use client";

import { useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { Markdown } from "./markdown";
import { Menu } from "../ui";
import type { ChatMsg, FileMeta } from "@/lib/types";
import type { DictKey } from "@/lib/i18n/locales/en";

type Props = {
  msg: ChatMsg;
  conversationId: string | null;
  isLast: boolean;
  busy: boolean;
  canSpeak: boolean;
  speaking: boolean;
  onRegenerate: () => void;
  onSpeak: () => void;
  onReport: () => void;
  /** Open the Feedback / Report issue sheet for this reply. */
  onSendFeedback: () => void;
  onRetry: () => void;
  onFeedback: (rating: 1 | -1 | 0) => void;
  onNotify: (text: string) => void;
};

/** Share a file through the system share sheet when available, else download it. */
async function shareFile(f: FileMeta): Promise<"shared" | "downloaded" | "cancelled"> {
  const url = `/api/files/${f.id}`;
  try {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const file = new File([blob], f.filename, { type: blob.type || f.mime });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: f.filename });
      return "shared";
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") return "cancelled";
  }
  downloadFile(f);
  return "downloaded";
}

function downloadFile(f: FileMeta) {
  const a = document.createElement("a");
  a.href = `/api/files/${f.id}?download=1`;
  a.download = f.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function Attachment({ f }: { f: FileMeta }) {
  const { t } = useI18n();
  if (f.kind === "generated") {
    return (
      <figure className="group/img relative w-fit max-w-full overflow-hidden rounded-2xl border border-line">
        <a href={`/api/files/${f.id}`} target="_blank" rel="noopener">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/files/${f.id}`} alt={f.filename} className="block max-h-[28rem] w-auto max-w-full" loading="lazy" />
        </a>
        <figcaption className="absolute end-2 top-2 flex gap-1">
          <button type="button" className="icon-btn !h-8 !w-8 !rounded-full bg-black/55 !text-white backdrop-blur hover:bg-black/70" onClick={() => downloadFile(f)} aria-label={`${t("chat.download")}: ${f.filename}`} title={t("chat.download")}>
            <Icon.Download size={16} />
          </button>
          <button type="button" className="icon-btn !h-8 !w-8 !rounded-full bg-black/55 !text-white backdrop-blur hover:bg-black/70" onClick={() => void shareFile(f)} aria-label={`${t("chat.share")}: ${f.filename}`} title={t("chat.share")}>
            <Icon.Share size={16} />
          </button>
        </figcaption>
      </figure>
    );
  }
  if (f.kind === "image") {
    return (
      <a href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="block overflow-hidden rounded-xl border border-line">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/files/${f.id}`} alt={f.filename} className="max-h-48 w-auto" loading="lazy" />
      </a>
    );
  }
  return (
    <a href={`/api/files/${f.id}`} className="flex max-w-xs items-center gap-2 rounded-xl border border-line bg-soft px-3 py-2 text-sm hover:bg-hover" title={t("chat.download")}>
      <Icon.File size={16} />
      <span className="truncate" dir="auto">{f.filename}</span>
      {f.scan_status === "unscanned" && <span className="shrink-0 text-xs text-warning" title={t("chat.unscanned")}>⚠</span>}
    </a>
  );
}

const NOTICE_KEYS: Record<string, DictKey> = {
  truncated: "chat.truncated",
  search_failed: "chat.searchFailed",
  search_not_configured: "errors.search_not_configured",
  history_trimmed: "chat.historyTrimmed",
};

export function MessageView({ msg, conversationId, isLast, busy, canSpeak, speaking, onRegenerate, onSpeak, onReport, onSendFeedback, onRetry, onFeedback, onNotify }: Props) {
  const { t, te } = useI18n();
  const [copied, setCopied] = useState(false);

  if (msg.role === "user") {
    return (
      <div className="flex flex-col items-end gap-2">
        {msg.attachments.length > 0 && (
          <div className="flex max-w-[85%] flex-wrap justify-end gap-2">{msg.attachments.map((f) => <Attachment key={f.id} f={f} />)}</div>
        )}
        {msg.content && (
          <div className="bidi-plain max-w-[85%] whitespace-pre-wrap break-words rounded-3xl rounded-se-lg bg-soft px-4 py-2.5 leading-relaxed sm:max-w-[75%]" dir="auto">
            {msg.content}
          </div>
        )}
      </div>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      onNotify(t("chat.copyFailed"));
    }
  };
  const shareText = async () => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text: msg.content });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    await copy();
    onNotify(t("chat.shareCopied"));
  };
  const streaming = msg.status === "streaming";
  const exportUrl = (format: string) => `/api/conversations/${conversationId}/export?format=${format}&messageId=${msg.id}`;

  return (
    // Flat, full-width reply (no card, avatar or label). The text itself is dir="auto" (Markdown);
    // the action bar follows the UI direction. The model that answered stays visible in the
    // "More" menu and the header's model menu.
    <div className="group/msg w-full min-w-0 space-y-2" data-testid="assistant-message" data-model={msg.modelLabel ?? ""}>
        {msg.reasoning && (
          <details className="rounded-xl border border-line bg-soft/60 px-3 py-2 text-sm" open={streaming && !msg.content}>
            <summary className="cursor-pointer select-none text-muted">
              {streaming && !msg.content ? t("chat.thinking") : t("chat.reasoningLabel")}
            </summary>
            <div className="mt-2 whitespace-pre-wrap text-muted" dir="auto">{msg.reasoning}</div>
          </details>
        )}
        {msg.notices?.map((n, i) => (
          <div key={i} className="rounded-lg border border-line bg-soft px-3 py-1.5 text-xs text-muted" role="status">
            {t(NOTICE_KEYS[n.code] ?? "errors.internal")}
            {n.files?.length ? `: ${n.files.join(", ")}` : ""}
          </div>
        ))}
        {streaming && !msg.content && !msg.reasoning && (
          <div className="flex items-center gap-2 text-sm text-muted" role="status">
            <span className="thinking-dots" aria-hidden><span /><span /><span /></span>
            <span className="sr-only">{t("chat.thinking")}</span>
          </div>
        )}
        {msg.content && (
          <div className={streaming ? "typing-cursor" : ""}>
            <Markdown text={msg.content} />
          </div>
        )}
        {msg.attachments.length > 0 && <div className="flex flex-wrap gap-2">{msg.attachments.map((f) => <Attachment key={f.id} f={f} />)}</div>}
        {msg.sources.length > 0 && (
          <div className="pt-1">
            <div className="mb-1 text-xs font-medium text-muted">{t("chat.sources")}</div>
            <ol className="flex flex-wrap gap-2">
              {msg.sources.map((s, i) => {
                let host = s.url;
                try { host = new URL(s.url).hostname.replace(/^www\./, ""); } catch { /* keep url */ }
                return (
                  <li key={s.url}>
                    <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="flex max-w-[16rem] items-center gap-1.5 rounded-lg border border-line bg-soft px-2 py-1 text-xs hover:bg-hover" title={s.title}>
                      <span className="font-semibold text-accent">{i + 1}</span>
                      <span className="truncate" dir="auto">{s.title}</span>
                      <span className="shrink-0 text-subtle" dir="ltr">{host}</span>
                    </a>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
        {msg.status === "stopped" && <p className="text-xs text-muted">{t("chat.stopped")}</p>}
        {msg.status === "refused" && <p className="text-sm text-warning">{t("chat.refused")}</p>}
        {msg.status === "error" && (
          <div className="flex items-center gap-3 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm" role="alert">
            <span className="flex-1">{te(msg.errorCode ?? "internal")}</span>
            {isLast && !busy && <button className="btn !py-1 text-xs" onClick={onRetry}>{t("common.retry")}</button>}
          </div>
        )}
        {!streaming && (msg.content || msg.attachments.length > 0) && (
          <div
            className={`-ms-1.5 flex max-w-full flex-wrap items-center gap-0.5 text-muted transition-opacity ${isLast ? "" : "md:opacity-0 md:group-hover/msg:opacity-100 md:focus-within:opacity-100"}`}
            role="toolbar"
            aria-label={t("chat.messageActions")}
          >
            {msg.content && (
              <button className="icon-btn !h-8 !w-8" onClick={copy} aria-label={t("common.copy")} title={t("common.copy")}>
                {copied ? <Icon.Check size={16} /> : <Icon.Copy size={16} />}
              </button>
            )}
            {isLast && !busy && (
              <button className="icon-btn !h-8 !w-8" onClick={onRegenerate} aria-label={t("chat.regenerate")} title={t("chat.regenerate")}>
                <Icon.Refresh size={16} />
              </button>
            )}
            {msg.persisted && !msg.id.startsWith("tmp-") && (
              <>
                <button
                  className={`icon-btn !h-8 !w-8 ${msg.feedback === 1 ? "!text-accent" : ""}`}
                  onClick={() => onFeedback(msg.feedback === 1 ? 0 : 1)}
                  aria-pressed={msg.feedback === 1}
                  aria-label={t("chat.goodResponse")}
                  title={t("chat.goodResponse")}
                >
                  <Icon.ThumbUp size={16} />
                </button>
                <button
                  className={`icon-btn !h-8 !w-8 ${msg.feedback === -1 ? "!text-accent" : ""}`}
                  onClick={() => onFeedback(msg.feedback === -1 ? 0 : -1)}
                  aria-pressed={msg.feedback === -1}
                  aria-label={t("chat.badResponse")}
                  title={t("chat.badResponse")}
                >
                  <Icon.ThumbDown size={16} />
                </button>
              </>
            )}
            {msg.content && (
              <Menu
                label={t("chat.shareExport")}
                align="start"
                up
                triggerClassName="!h-8 !w-8"
                trigger={<Icon.Share size={16} />}
                items={[
                  { label: t("chat.share"), icon: <Icon.Share size={15} />, onSelect: () => void shareText() },
                  ...(msg.persisted && conversationId
                    ? [
                        { label: t("chat.exportMd"), icon: <Icon.Download size={15} />, onSelect: () => (window.location.href = exportUrl("md")) },
                        { label: t("chat.exportDocx"), icon: <Icon.Download size={15} />, onSelect: () => (window.location.href = exportUrl("docx")) },
                      ]
                    : []),
                ]}
              />
            )}
            <Menu
              label={t("chat.more")}
              align="start"
              up
              triggerClassName="!h-8 !w-8"
              trigger={<Icon.Dots size={16} />}
              note={msg.modelLabel ? t("chat.answeredBy", { model: msg.modelLabel }) : undefined}
              items={[
                ...(canSpeak && msg.content
                  ? [{ label: speaking ? t("chat.stopReading") : t("chat.readAloud"), icon: <Icon.Speaker size={15} />, onSelect: onSpeak }]
                  : []),
                { label: t("feedback.open"), icon: <Icon.Feedback size={15} />, onSelect: onSendFeedback },
                ...(msg.persisted && conversationId ? [{ label: t("chat.report"), icon: <Icon.Flag size={15} />, onSelect: onReport }] : []),
              ]}
            />
          </div>
        )}
    </div>
  );
}
