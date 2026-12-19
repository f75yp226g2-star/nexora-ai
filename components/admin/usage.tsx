"use client";

import { useI18n } from "@/components/i18n-provider";
import { Loadable, PageTitle, Table, Td, useAdminData } from "./shell";

type Usage = {
  byDay: { day: string; requests: number; tokens_in: number; tokens_out: number; cost: number }[];
  byModel: { model: string; kind: string; requests: number; tokens_in: number; tokens_out: number; cost: number; failures: number }[];
  topUsers: { email: string; requests: number; tokens: number; cost: number }[];
};

export function AdminUsage() {
  const { t, fmtNum, fmtDate } = useI18n();
  const { data, error, loading, reload } = useAdminData<Usage>("/api/admin/usage");
  const usd = (n: number) => fmtNum(n, { style: "currency", currency: "USD", maximumFractionDigits: 6 });
  const max = Math.max(1, ...(data?.byDay ?? []).map((d) => d.tokens_in + d.tokens_out));
  return (
    <>
      <PageTitle actions={<button className="btn" onClick={() => void reload()}>{t("common.refresh")}</button>}>
        {t("admin.usage")} <span className="text-base font-normal text-muted">· {t("admin.us.last30")}</span>
      </PageTitle>
      <p className="text-sm text-muted">{t("admin.us.costNote")}</p>
      <Loadable loading={loading} error={error} hasData={!!data}>
        {data && data.byDay.length === 0 ? (
          <p className="card p-5 text-center text-muted">{t("admin.us.empty")}</p>
        ) : (
          data && (
            <>
              <section className="space-y-2">
                <h3 className="font-semibold">{t("admin.us.byDay")}</h3>
                <Table head={[t("admin.us.date"), t("admin.us.requests"), t("admin.us.tokensIn"), t("admin.us.tokensOut"), t("admin.us.cost"), ""]}>
                  {data.byDay.map((d) => (
                    <tr key={d.day}>
                      <Td className="whitespace-nowrap">{fmtDate(`${d.day}T00:00:00Z`, { dateStyle: "medium", timeZone: "UTC" })}</Td>
                      <Td className="tabular-nums">{fmtNum(d.requests)}</Td>
                      <Td className="tabular-nums">{fmtNum(d.tokens_in)}</Td>
                      <Td className="tabular-nums">{fmtNum(d.tokens_out)}</Td>
                      <Td className="tabular-nums">{usd(d.cost)}</Td>
                      <Td className="w-1/4">
                        <div className="h-2 rounded bg-soft" aria-hidden>
                          <div className="h-2 rounded bg-accent" style={{ width: `${((d.tokens_in + d.tokens_out) / max) * 100}%` }} />
                        </div>
                      </Td>
                    </tr>
                  ))}
                </Table>
              </section>
              <section className="space-y-2">
                <h3 className="font-semibold">{t("admin.us.byModel")}</h3>
                <Table head={[t("admin.us.model"), t("admin.us.requests"), t("admin.us.tokensIn"), t("admin.us.tokensOut"), t("admin.us.cost"), t("admin.errors")]}>
                  {data.byModel.map((m) => (
                    <tr key={`${m.model}-${m.kind}`}>
                      <Td>
                        {m.model} <span className="text-muted">· {m.kind === "image" ? t("admin.m.kindImage") : t("admin.m.kindChat")}</span>
                      </Td>
                      <Td className="tabular-nums">{fmtNum(m.requests)}</Td>
                      <Td className="tabular-nums">{fmtNum(m.tokens_in)}</Td>
                      <Td className="tabular-nums">{fmtNum(m.tokens_out)}</Td>
                      <Td className="tabular-nums">{usd(m.cost)}</Td>
                      <Td className="tabular-nums">{fmtNum(m.failures)}</Td>
                    </tr>
                  ))}
                </Table>
              </section>
              <section className="space-y-2">
                <h3 className="font-semibold">{t("admin.us.topUsers")}</h3>
                <Table head={[t("admin.us.user"), t("admin.us.requests"), t("admin.u.tokens30"), t("admin.us.cost")]}>
                  {data.topUsers.map((u) => (
                    <tr key={u.email}>
                      <Td className="break-all">{u.email}</Td>
                      <Td className="tabular-nums">{fmtNum(u.requests)}</Td>
                      <Td className="tabular-nums">{fmtNum(u.tokens)}</Td>
                      <Td className="tabular-nums">{usd(u.cost)}</Td>
                    </tr>
                  ))}
                </Table>
              </section>
            </>
          )
        )}
      </Loadable>
    </>
  );
}
