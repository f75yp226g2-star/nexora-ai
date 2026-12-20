"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Icon, Logo } from "@/components/icons";
import { Alert, Spinner } from "@/components/ui";
import { api } from "@/lib/client/api";
import type { DictKey } from "@/lib/i18n";

const NAV: { href: string; key: DictKey; staff?: boolean }[] = [
  { href: "/admin", key: "admin.overview" },
  { href: "/admin/users", key: "admin.users" },
  { href: "/admin/providers", key: "admin.providers" },
  { href: "/admin/usage", key: "admin.usage" },
  { href: "/admin/settings", key: "admin.settings" },
  { href: "/admin/reports", key: "admin.reports", staff: true },
  { href: "/admin/feedback", key: "admin.feedback", staff: true },
  { href: "/admin/audit", key: "admin.audit" },
  { href: "/admin/errors", key: "admin.errors" },
];

export function AdminShell({ role, children }: { role: string; children: React.ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  const items = NAV.filter((n) => role === "admin" || n.staff);
  return (
    <div className="min-h-full">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <Link href="/chat" className="icon-btn" aria-label={t("admin.backToChat")}>
          <Icon.Chevron className="rotate-90 rtl:-rotate-90" />
        </Link>
        <Logo size={24} />
        <h1 className="text-lg font-semibold">{t("admin.title")}</h1>
      </header>
      <div className="mx-auto flex max-w-7xl flex-col gap-6 p-4 md:flex-row">
        <nav className="md:w-52 md:shrink-0" aria-label={t("admin.title")}>
          <ul className="flex gap-1 overflow-x-auto md:flex-col">
            {items.map((n) => {
              const active = n.href === "/admin" ? path === "/admin" : path.startsWith(n.href);
              return (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={active ? "page" : undefined}
                    className={`block whitespace-nowrap rounded-lg px-3 py-2 text-sm ${active ? "bg-hover font-medium" : "text-muted hover:bg-soft"}`}
                  >
                    {t(n.key)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <main id="main" className="min-w-0 flex-1 space-y-6">
          {children}
        </main>
      </div>
    </div>
  );
}

/** Loads JSON from an admin endpoint, with error and reload handling. */
export function useAdminData<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

export function Loadable({ loading, error, hasData, children }: { loading: boolean; error: unknown; hasData: boolean; children: React.ReactNode }) {
  const { te } = useI18n();
  if (error) return <Alert>{te(error)}</Alert>;
  if (loading && !hasData)
    return (
      <div className="flex justify-center p-8">
        <Spinner />
      </div>
    );
  return <>{children}</>;
}

export function PageTitle({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-semibold">{children}</h2>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Table({ head, children, empty }: { head: React.ReactNode[]; children: React.ReactNode; empty?: string | false }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
      {empty && <p className="p-6 text-center text-sm text-muted">{empty}</p>}
    </div>
  );
}

export function Td({ children, className = "" }: { children?: React.ReactNode; className?: string }) {
  return <td className={`px-3 py-2 align-top ${className}`}>{children}</td>;
}
