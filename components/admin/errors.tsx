"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Alert } from "@/components/ui";
import { api } from "@/lib/client/api";
import { Loadable, PageTitle, useAdminData } from "./shell";

type ErrorEvent = { id: number; source: string; message: string; context: Record<string, unknown>; created_at: string };

export function AdminErrors() {
  const { t, te, fmtDate } = useI18n();
  const { data, error, loading, reload } = useAdminData<{ errors: ErrorEvent[] }>("/api/admin/errors");
  const [err, setErr] = useState<string | null>(null);
  const errors = data?.errors ?? [];
  async function clear() {
    if (!window.confirm(t("admin.e.clearConfirm"))) return;
    try {
      await api("/api/admin/errors", { method: "DELETE" });
      await reload();
    } catch (e) {
      setErr(te(e));
    }
  }
  return (
    <>
      <PageTitle
        actions={
          <>
            <button className="btn" onClick={() => void reload()}>{t("common.refresh")}</button>
            <button className="btn btn-danger" disabled={errors.length === 0} onClick={() => void clear()}>{t("admin.e.clear")}</button>
          </>
        }
      >
        {t("admin.errors")}
      </PageTitle>
      {err && <Alert>{err}</Alert>}
      <Loadable loading={loading} error={error} hasData={!!data}>
        {errors.length === 0 && <p className="card p-5 text-center text-muted">{t("admin.e.none")}</p>}
        <ul className="space-y-2">
          {errors.map((e) => (
            <li key={e.id} className="card p-5 space-y-1">
              <div className="flex flex-wrap justify-between gap-2 text-sm">
                <span className="font-mono">{e.source}</span>
                <span className="text-muted">{fmtDate(e.created_at)}</span>
              </div>
              <p className="break-words">{e.message}</p>
              {Object.keys(e.context ?? {}).length > 0 && (
                <details>
                  <summary className="cursor-pointer text-sm text-muted">{t("admin.e.context")}</summary>
                  <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-soft p-3 text-xs whitespace-pre-wrap break-all">{JSON.stringify(e.context, null, 2)}</pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      </Loadable>
    </>
  );
}
