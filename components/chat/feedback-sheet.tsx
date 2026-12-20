"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { Alert, Spinner } from "../ui";
import { api } from "@/lib/client/api";
import { recentClientErrors } from "@/lib/client/recent-errors";
import { FEEDBACK_CATEGORIES, FEEDBACK_TAGS, type Diagnostics, type FeedbackCategory, type FeedbackTag } from "@/lib/feedback";
import type { DictKey } from "@/lib/i18n/locales/en";

export type FeedbackTarget = { category?: FeedbackCategory; messageId?: string | null; conversationId?: string | null };

const CAT_KEY: Record<FeedbackCategory, DictKey> = {
  bug: "feedback.cat.bug",
  ux: "feedback.cat.ux",
  response: "feedback.cat.response",
  feature: "feedback.cat.feature",
};
const TAG_KEY: Record<FeedbackTag, DictKey> = {
  rtl_ltr: "feedback.tag.rtl_ltr",
  mobile_safari: "feedback.tag.mobile_safari",
  streaming: "feedback.tag.streaming",
};
const isUuid = (v: string | null | undefined) => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function collectDiagnostics(target: FeedbackTarget): Diagnostics {
  return {
    route: location.pathname,
    conversationId: isUuid(target.conversationId) ? target.conversationId : null,
    messageId: isUuid(target.messageId) ? target.messageId : null,
    viewport: { width: window.innerWidth, height: window.innerHeight, dpr: Math.round((window.devicePixelRatio || 1) * 100) / 100 },
    userAgent: navigator.userAgent.slice(0, 500),
    locale: document.documentElement.lang || undefined,
    dir: document.documentElement.dir === "rtl" ? "rtl" : "ltr",
    online: navigator.onLine,
    recentErrors: recentClientErrors(),
  };
}

/**
 * Feedback / Report issue: a bottom sheet on phones, a centred dialog on larger screens.
 * Saves to /api/feedback (Admin → Feedback) and shows a confirmation with the reference.
 */
export function FeedbackSheet({ target, onClose }: { target: FeedbackTarget; onClose: () => void }) {
  const { t, te } = useI18n();
  const titleId = useId();
  const commentId = useId();
  const ref = useRef<HTMLDivElement>(null);
  // Mounted fresh for each opening (the parent keys it), so the form always starts clean.
  const [category, setCategory] = useState<FeedbackCategory>(target.category ?? (target.messageId ? "response" : "bug"));
  const [comment, setComment] = useState("");
  const [tags, setTags] = useState<FeedbackTag[]>([]);
  const [includeDiag, setIncludeDiag] = useState(true);
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<unknown>(null);
  const [doneRef, setDoneRef] = useState("");

  const diagnostics = useMemo(() => collectDiagnostics(target), [target]);

  // Focus, Escape and a simple focus trap, as in the other dialogs.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusables = () =>
      Array.from(el?.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, summary, [tabindex]:not([tabindex='-1'])") ?? []).filter((x) => !x.hasAttribute("disabled"));
    el?.querySelector<HTMLElement>("[aria-checked='true'][role='radio']")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      if (e.key === "Tab") {
        const f = focusables();
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [onClose]);

  const toggleTag = (tag: FeedbackTag) => setTags((cur) => (cur.includes(tag) ? cur.filter((x) => x !== tag) : [...cur, tag]));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comment.trim() || state === "busy") return;
    setState("busy");
    setError(null);
    try {
      const r = await api<{ id: string; ref: string }>("/api/feedback", {
        json: {
          category,
          comment: comment.trim(),
          tags,
          messageId: isUuid(target.messageId) ? target.messageId : null,
          conversationId: isUuid(target.conversationId) ? target.conversationId : null,
          diagnostics: includeDiag ? collectDiagnostics(target) : null,
        },
      });
      setDoneRef(r.ref);
      setState("done");
    } catch (err) {
      console.warn("[feedback] submit failed", err);
      setError(err);
      setState("idle");
    }
  };

  const vp = diagnostics.viewport;
  const ua = diagnostics.userAgent;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="feedback-sheet"
        className="sheet-bg flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl shadow-2xl sm:max-w-lg sm:rounded-3xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-line sm:hidden" aria-hidden />
        <header className="flex shrink-0 items-center justify-between gap-3 px-5 pb-2 pt-3">
          <h2 id={titleId} className="min-w-0 text-lg font-semibold">{t("feedback.title")}</h2>
          <button type="button" className="sheet-round icon-btn !h-9 !w-9 !rounded-full" onClick={onClose} aria-label={t("common.close")}>
            <Icon.X size={18} />
          </button>
        </header>

        {state === "done" ? (
          <div className="space-y-4 px-5 pb-6 pt-2 text-center" role="status" data-testid="feedback-done">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent/15 text-accent"><Icon.Check size={28} /></div>
            <p className="text-base font-semibold">{t("feedback.thanks")}</p>
            <p className="text-sm text-muted">{t("feedback.thanksHelp", { ref: doneRef })}</p>
            <button type="button" className="btn btn-primary w-full" onClick={onClose}>{t("common.close")}</button>
          </div>
        ) : (
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4">
              {error != null && <Alert>{te(error)}</Alert>}

              <fieldset>
                <legend className="mb-2 text-sm font-medium">{t("feedback.category")}</legend>
                <div role="radiogroup" aria-label={t("feedback.category")} className="grid grid-cols-2 gap-2">
                  {FEEDBACK_CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={category === c}
                      onClick={() => setCategory(c)}
                      className={`min-h-11 rounded-2xl border px-3 py-2 text-start text-sm leading-snug transition ${category === c ? "border-accent bg-accent/10 font-medium" : "border-line bg-elev hover:bg-hover"}`}
                    >
                      {t(CAT_KEY[c])}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div>
                <label htmlFor={commentId} className="mb-2 block text-sm font-medium">{t("feedback.comment")}</label>
                <textarea
                  id={commentId}
                  className="input min-h-28 w-full"
                  dir="auto"
                  maxLength={4000}
                  required
                  placeholder={t("feedback.commentPlaceholder")}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
                <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("feedback.tags")}>
                  {FEEDBACK_TAGS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={tags.includes(tag)}
                      onClick={() => toggleTag(tag)}
                      className={`min-h-9 rounded-full border px-3 text-xs transition ${tags.includes(tag) ? "border-accent bg-accent/10 text-fg" : "border-line text-muted hover:bg-hover"}`}
                    >
                      <span dir="auto">{t(TAG_KEY[tag])}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl bg-elev p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{t("feedback.includeDiagnostics")}</p>
                    <p className="text-xs text-muted">{t("feedback.diagnosticsHelp")}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeDiag}
                    aria-label={t("feedback.includeDiagnostics")}
                    data-testid="feedback-diagnostics-toggle"
                    onClick={() => setIncludeDiag((v) => !v)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition ${includeDiag ? "bg-accent" : "bg-hover"}`}
                  >
                    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${includeDiag ? "start-[22px]" : "start-0.5"}`} />
                  </button>
                </div>
                {includeDiag && (
                  <details className="mt-2 text-xs">
                    <summary className="cursor-pointer text-muted">{t("feedback.diagnostics")}</summary>
                    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted" dir="ltr" data-testid="feedback-diagnostics">
                      <dt>route</dt><dd className="break-all">{diagnostics.route}</dd>
                      {diagnostics.conversationId && (<><dt>session</dt><dd className="break-all">{diagnostics.conversationId}</dd></>)}
                      {diagnostics.messageId && (<><dt>message</dt><dd className="break-all">{diagnostics.messageId}</dd></>)}
                      <dt>viewport</dt><dd>{vp.width}×{vp.height} @{vp.dpr}x</dd>
                      <dt>locale</dt><dd>{diagnostics.locale} ({diagnostics.dir})</dd>
                      <dt>agent</dt><dd className="break-all">{ua}</dd>
                      <dt>errors</dt>
                      <dd className="break-all">
                        {diagnostics.recentErrors.length === 0
                          ? t("feedback.noErrors")
                          : diagnostics.recentErrors.map((er, i) => <div key={i}>• {er.message}</div>)}
                      </dd>
                    </dl>
                  </details>
                )}
              </div>
            </div>
            <div className="shrink-0 border-t border-line px-5 py-3">
              <button type="submit" className="btn btn-primary w-full" disabled={state === "busy" || !comment.trim()}>
                {state === "busy" ? <Spinner /> : t("feedback.submit")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
