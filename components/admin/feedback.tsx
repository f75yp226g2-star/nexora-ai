"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Alert } from "@/components/ui";
import { api } from "@/lib/client/api";
import type { DictKey } from "@/lib/i18n";
import { Loadable, PageTitle, useAdminData } from "./shell";

type Feedback = {
  id: string;
  category: "bug" | "ux" | "response" | "feature";
  comment: string;
  tags: string[];
  diagnostics: Record<string, unknown> | null;
  message_id: string | null;
  conversation_id: string | null;
  status: "open" | "resolved";
  created_at: string;
  user_email: string | null;
  is_guest: boolean;
};

const CATEGORY: Record<Feedback["category"], DictKey> = {
  bug: "feedback.cat.bug",
  ux: "feedback.cat.ux",
  response: "feedback.cat.response",
  feature: "feedback.cat.feature",
};
const TAG: Record<string, DictKey> = {
  rtl_ltr: "feedback.tag.rtl_ltr",
  mobile_safari: "feedback.tag.mobile_safari",
  streaming: "feedback.tag.streaming",
};

/** Admin → Feedback: in-app bug reports and feedback, newest first. */
export function AdminFeedback() {
  const { t, te, fmtDate } = useI18n();
  const { data, error, loading, reload } = useAdminData<{ feedback: Feedback[] }>("/api/admin/feedback");
  const [err, setErr] = useState<string | null>(null);
  const items = data?.feedback ?? [];
  async function setStatus(id: string, status: Feedback["status"]) {
    try {
      await api("/api/admin/feedback", { method: "PATCH", json: { id, status } });
      await reload();
    } catch (e) {
      setErr(te(e));
    }
  }
  return (
    <>
      <PageTitle actions={<button className="btn" onClick={() => void reload()}>{t("common.refresh")}</button>}>{t("admin.feedback")}</PageTitle>
      {err && <Alert>{err}</Alert>}
      <Loadable loading={loading} error={error} hasData={!!data}>
        {items.length === 0 && <p className="card p-5 text-center text-muted">{t("admin.fb.none")}</p>}
        <ul className="space-y-2" data-testid="admin-feedback-list">
          {items.map((f) => (
            <li key={f.id} className="card space-y-2 p-5" data-testid="admin-feedback-item">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-soft px-2.5 py-0.5 font-medium">{t(CATEGORY[f.category])}</span>
                  {f.tags.map((tag) => (
                    <span key={tag} className="rounded-full border border-line px-2 py-0.5 text-xs text-muted">{TAG[tag] ? t(TAG[tag]) : tag}</span>
                  ))}
                  <span className={`text-xs ${f.status === "open" ? "text-warning" : "text-muted"}`}>{t(f.status === "open" ? "admin.fb.open" : "admin.fb.resolved")}</span>
                </span>
                <span className="text-muted">{fmtDate(f.created_at)}</span>
              </div>
              <p className="whitespace-pre-wrap break-words" dir="auto">{f.comment}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span dir="ltr" className="break-all">
                  {f.is_guest ? t("admin.fb.guest") : f.user_email}
                  {f.message_id ? ` · msg ${f.message_id.slice(0, 8)}` : ""}
                  {` · #${f.id.slice(0, 8).toUpperCase()}`}
                </span>
                <button className="btn !py-1 text-xs" onClick={() => void setStatus(f.id, f.status === "open" ? "resolved" : "open")}>
                  {t(f.status === "open" ? "admin.fb.markResolved" : "admin.fb.reopen")}
                </button>
              </div>
              {f.diagnostics ? (
                <details>
                  <summary className="cursor-pointer text-sm text-muted">{t("feedback.diagnostics")}</summary>
                  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-soft p-3 text-xs" dir="ltr">{JSON.stringify(f.diagnostics, null, 2)}</pre>
                </details>
              ) : (
                <p className="text-xs text-subtle">{t("admin.fb.noDiagnostics")}</p>
              )}
            </li>
          ))}
        </ul>
      </Loadable>
    </>
  );
}
