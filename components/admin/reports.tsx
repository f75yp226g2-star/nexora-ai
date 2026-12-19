"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Dialog, Field, Toggle } from "@/components/ui";
import { api } from "@/lib/client/api";
import type { DictKey } from "@/lib/i18n";
import { Loadable, PageTitle, useAdminData } from "./shell";

type Status = "open" | "resolved" | "dismissed";
type Report = {
  id: string;
  source: "user" | "automatic";
  reason: string;
  details: string | null;
  excerpt: string | null;
  status: Status;
  resolution_note: string | null;
  created_at: string;
  resolved_at: string | null;
  subject_user_id: string | null;
  subject_email: string | null;
  subject_status: string | null;
  reporter_email: string | null;
};

function reasonKey(r: string): DictKey {
  return (r === "blocked_term" || r === "provider_moderation" ? `admin.r.reason.${r}` : `chat.reason.${r}`) as DictKey;
}

export function AdminReports() {
  const { t, fmtDate } = useI18n();
  const [status, setStatus] = useState<Status>("open");
  const { data, error, loading, reload } = useAdminData<{ reports: Report[] }>(`/api/admin/reports?status=${status}`);
  const [acting, setActing] = useState<{ report: Report; to: "resolved" | "dismissed" } | null>(null);
  const tabs: { id: Status; key: DictKey }[] = [
    { id: "open", key: "admin.r.open" },
    { id: "resolved", key: "admin.r.resolved" },
    { id: "dismissed", key: "admin.r.dismissed" },
  ];
  const reports = data?.reports ?? [];
  return (
    <>
      <PageTitle>{t("admin.reports")}</PageTitle>
      <div role="tablist" className="flex gap-1">
        {tabs.map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={status === x.id}
            className={`rounded-lg px-3 py-1.5 text-sm ${status === x.id ? "bg-hover font-medium" : "text-muted hover:bg-soft"}`}
            onClick={() => setStatus(x.id)}
          >
            {t(x.key)}
          </button>
        ))}
      </div>
      <Loadable loading={loading} error={error} hasData={!!data}>
        {reports.length === 0 && <p className="card p-5 text-center text-muted">{t("admin.r.none")}</p>}
        <ul className="space-y-3">
          {reports.map((r) => (
            <li key={r.id} className="card p-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium">
                  {t(reasonKey(r.reason))}{" "}
                  <span className="text-sm font-normal text-muted">
                    · {r.source === "user" ? t("admin.r.sourceUser") : t("admin.r.sourceAutomatic")} · {fmtDate(r.created_at)}
                  </span>
                </div>
                {r.status === "open" && (
                  <div className="flex gap-2">
                    <button className="btn py-1 text-xs" onClick={() => setActing({ report: r, to: "dismissed" })}>{t("admin.r.dismiss")}</button>
                    <button className="btn btn-primary py-1 text-xs" onClick={() => setActing({ report: r, to: "resolved" })}>{t("admin.r.resolve")}</button>
                  </div>
                )}
              </div>
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                <dt className="text-muted">{t("admin.r.subject")}</dt>
                <dd className="break-all">
                  {r.subject_email ?? "—"}
                  {r.subject_status === "suspended" && <span className="ms-2 text-danger">({t("admin.status.suspended")})</span>}
                </dd>
                {r.reporter_email && (
                  <>
                    <dt className="text-muted">{t("admin.r.reporter")}</dt>
                    <dd className="break-all">{r.reporter_email}</dd>
                  </>
                )}
                {r.details && (
                  <>
                    <dt className="text-muted">{t("admin.r.details")}</dt>
                    <dd className="whitespace-pre-wrap break-words">{r.details}</dd>
                  </>
                )}
                {r.resolution_note && (
                  <>
                    <dt className="text-muted">{t("admin.r.note")}</dt>
                    <dd className="whitespace-pre-wrap break-words">{r.resolution_note}</dd>
                  </>
                )}
              </dl>
              {r.excerpt && (
                <details>
                  <summary className="cursor-pointer text-sm text-muted">{t("admin.r.excerpt")}</summary>
                  <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-soft p-3 text-xs whitespace-pre-wrap break-words">{r.excerpt}</pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      </Loadable>
      {acting && (
        <ResolveDialog
          report={acting.report}
          to={acting.to}
          onClose={() => setActing(null)}
          onDone={() => {
            setActing(null);
            void reload();
          }}
        />
      )}
    </>
  );
}

function ResolveDialog({ report, to, onClose, onDone }: { report: Report; to: "resolved" | "dismissed"; onClose: () => void; onDone: () => void }) {
  const { t, te } = useI18n();
  const [note, setNote] = useState("");
  const [suspend, setSuspend] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(`/api/admin/reports/${report.id}`, { method: "PATCH", json: { status: to, note, suspendUser: suspend } });
      onDone();
    } catch (e2) {
      setErr(te(e2));
    }
  }
  return (
    <Dialog open onClose={onClose} title={to === "resolved" ? t("admin.r.resolve") : t("admin.r.dismiss")}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t("admin.r.note")}>
          <textarea className="input min-h-24" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {to === "resolved" && report.subject_user_id && report.subject_status !== "suspended" && (
          <Toggle checked={suspend} onChange={setSuspend} label={t("admin.r.suspendUser")} description={report.subject_email ?? undefined} />
        )}
        {err && <Alert>{err}</Alert>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>{t("common.cancel")}</button>
          <button className={`btn ${suspend ? "btn-danger" : "btn-primary"}`}>{t("common.confirm")}</button>
        </div>
      </form>
    </Dialog>
  );
}
