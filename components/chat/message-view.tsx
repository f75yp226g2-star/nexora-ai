"use client";

import { useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { AssistantAvatar } from "../brand-mark";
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
  onRetry: () => void;
};

export function Attachment({ f }: { f: FileMeta }) {
  const { t } = useI18n();
  if (f.kind === "image" || f.kind === "generated") {
    return (
      <a href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="block overflow-hidden rounded-xl border border-line">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/files/${f.id}`} alt={f.filename} className={f.kind === "generated" ? "max-h-[28rem] w-auto" : "max-h-48 w-auto"} loading="lazy" />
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

export function MessageView({ msg, conversationId, isLast, busy, canSpeak, speaking, onRegenerate, onSpeak, onReport, onRetry }: Props) {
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
    await navigator.clipboard.writeText(msg.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const streaming = msg.status === "streaming";
  const exportUrl = (format: string) => `/api/conversations/${conversationId}/export?format=${format}&messageId=${msg.id}`;

  return (
    <div className="group/msg flex gap-3 sm:gap-4">
      <div className="mt-0.5 shrink-0"><AssistantAvatar size={30} active={streaming} /></div>
      <div className="min-w-0 flex-1 space-y-2 pt-1">
        {msg.modelLabel && <div className="text-xs font-medium text-subtle">{msg.modelLabel}</div>}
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
        {!streaming && msg.content && (
          <div
            className={`-ms-2 flex items-center gap-0.5 text-muted transition-opacity ${isLast ? "" : "md:opacity-0 md:group-hover/msg:opacity-100 md:focus-within:opacity-100"}`}
            role="toolbar"
            aria-label={t("chat.messageActions")}
          >
            <button className="icon-btn !h-8 !w-8" onClick={copy} aria-label={t("common.copy")} title={t("common.copy")}>
              {copied ? <Icon.Check size={16} /> : <Icon.Copy size={16} />}
            </button>
            {canSpeak && (
              <button className="icon-btn !h-8 !w-8" onClick={onSpeak} aria-pressed={speaking} aria-label={speaking ? t("chat.stopReading") : t("chat.readAloud")} title={speaking ? t("chat.stopReading") : t("chat.readAloud")}>
                <Icon.Speaker size={16} />
              </button>
            )}
            {isLast && !busy && (
              <button className="icon-btn !h-8 !w-8" onClick={onRegenerate} aria-label={t("chat.regenerate")} title={t("chat.regenerate")}>
                <Icon.Refresh size={16} />
              </button>
            )}
            {msg.persisted && conversationId && (
              <>
                <Menu
                  label={t("common.export")}
                  align="start"
                  trigger={<Icon.Download size={16} />}
                  items={[
                    { label: t("chat.exportMd"), onSelect: () => (window.location.href = exportUrl("md")) },
                    { label: t("chat.exportDocx"), onSelect: () => (window.location.href = exportUrl("docx")) },
                  ]}
                />
                <button className="icon-btn !h-8 !w-8" onClick={onReport} aria-label={t("chat.report")} title={t("chat.report")}>
                  <Icon.Flag size={16} />
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
