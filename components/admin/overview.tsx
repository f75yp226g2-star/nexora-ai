"use client";

import { useI18n } from "@/components/i18n-provider";
import { Loadable, PageTitle, useAdminData } from "./shell";

type Overview = {
  stats: { users: number; active_today: number; tokens_today: number; cost_today: number; open_reports: number; errors_24h: number } | null;
  health: {
    database: boolean;
    email: boolean;
    emailVerificationRequired: boolean;
    scan: "ok" | "missing" | "error";
    search: string[];
    providers: string[];
  };
};

export function AdminOverview() {
  const { t, fmtNum } = useI18n();
  const { data, error, loading, reload } = useAdminData<Overview>("/api/admin/overview");
  const s = data?.stats;
  const tiles = s
    ? [
        { label: t("admin.totalUsers"), value: fmtNum(s.users) },
        { label: t("admin.activeToday"), value: fmtNum(s.active_today) },
        { label: t("admin.tokensToday"), value: fmtNum(s.tokens_today) },
        { label: t("admin.costToday"), value: fmtNum(s.cost_today, { style: "currency", currency: "USD", maximumFractionDigits: 6 }) },
        { label: t("admin.openReports"), value: fmtNum(s.open_reports), href: "/admin/reports" },
        { label: t("admin.errors24h"), value: fmtNum(s.errors_24h), href: "/admin/errors" },
      ]
    : [];
  const h = data?.health;
  const status = (state: "ok" | "missing" | "error", detail?: string) => (
    <span className={`inline-flex items-center gap-2 ${state === "ok" ? "text-success" : state === "error" ? "text-danger" : "text-warning"}`}>
      <span aria-hidden className="inline-block h-2 w-2 rounded-full bg-current" />
      {detail ?? t(state === "ok" ? "admin.h.ok" : state === "error" ? "admin.h.error" : "admin.h.missing")}
    </span>
  );
  return (
    <>
      <PageTitle actions={<button className="btn" onClick={() => void reload()}>{t("common.refresh")}</button>}>{t("admin.overview")}</PageTitle>
      <Loadable loading={loading} error={error} hasData={!!data}>
        {tiles.length > 0 && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {tiles.map((x) => {
              const inner = (
                <>
                  <div className="text-sm text-muted">{x.label}</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{x.value}</div>
                </>
              );
              return x.href ? (
                <a key={x.label} href={x.href} className="card block p-5 hover:bg-soft">{inner}</a>
              ) : (
                <div key={x.label} className="card p-5">{inner}</div>
              );
            })}
          </div>
        )}
        {h && (
          <section className="card p-5">
            <h3 className="mb-3 font-semibold">{t("admin.health")}</h3>
            <dl className="grid gap-2 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-6">
              <dt className="text-muted">{t("admin.h.database")}</dt>
              <dd>{status(h.database ? "ok" : "error")}</dd>
              <dt className="text-muted">{t("admin.h.providers")}</dt>
              <dd>{status(h.providers.length ? "ok" : "missing", h.providers.length ? h.providers.join(", ") : undefined)}</dd>
              <dt className="text-muted">{t("admin.h.email")}</dt>
              <dd>{status(h.email ? "ok" : "missing")}</dd>
              <dt className="text-muted">{t("admin.h.emailVerification")}</dt>
              <dd>{h.emailVerificationRequired ? t("common.yes") : t("common.no")}</dd>
              <dt className="text-muted">{t("admin.h.scan")}</dt>
              <dd>{status(h.scan)}</dd>
              <dt className="text-muted">{t("admin.h.search")}</dt>
              <dd>{status(h.search.length ? "ok" : "missing", h.search.length ? h.search.join(", ") : undefined)}</dd>
            </dl>
          </section>
        )}
      </Loadable>
    </>
  );
}
