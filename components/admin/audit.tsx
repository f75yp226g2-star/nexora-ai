"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Alert } from "@/components/ui";
import { api } from "@/lib/client/api";
import { Loadable, PageTitle, Table, Td, useAdminData } from "./shell";

type Entry = {
  id: number;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  created_at: string;
  actor_email: string | null;
};

export function AdminAudit() {
  const { t, te, fmtDate } = useI18n();
  const { data, error, loading, reload, setData } = useAdminData<{ entries: Entry[] }>("/api/admin/audit");
  const [more, setMore] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const entries = data?.entries ?? [];

  async function loadMore() {
    const last = entries.at(-1);
    if (!last) return;
    try {
      const r = await api<{ entries: Entry[] }>(`/api/admin/audit?before=${last.id}`);
      setData({ entries: [...entries, ...r.entries] });
      if (r.entries.length < 100) setMore(false);
    } catch (e) {
      setErr(te(e));
    }
  }

  return (
    <>
      <PageTitle actions={<button className="btn" onClick={() => { setMore(true); void reload(); }}>{t("common.refresh")}</button>}>{t("admin.audit")}</PageTitle>
      <Loadable loading={loading} error={error} hasData={!!data}>
        <Table
          head={[t("admin.a.time"), t("admin.a.actor"), t("admin.a.action"), t("admin.a.target"), t("admin.a.ip"), t("admin.a.metadata")]}
          empty={entries.length === 0 && t("admin.a.none")}
        >
          {entries.map((e) => (
            <tr key={e.id}>
              <Td className="whitespace-nowrap">{fmtDate(e.created_at)}</Td>
              <Td className="break-all">{e.actor_email ?? t("admin.a.system")}</Td>
              <Td className="font-mono text-xs">{e.action}</Td>
              <Td className="font-mono text-xs break-all">{e.target_type ? `${e.target_type}:${e.target_id ?? ""}` : ""}</Td>
              <Td className="font-mono text-xs">{e.ip ?? ""}</Td>
              <Td>
                {Object.keys(e.metadata ?? {}).length > 0 && (
                  <pre className="max-w-md overflow-auto text-xs whitespace-pre-wrap break-all">{JSON.stringify(e.metadata)}</pre>
                )}
              </Td>
            </tr>
          ))}
        </Table>
        {err && <Alert>{err}</Alert>}
        {more && entries.length >= 100 && (
          <button className="btn" onClick={() => void loadMore()}>{t("admin.loadMore")}</button>
        )}
      </Loadable>
    </>
  );
}
