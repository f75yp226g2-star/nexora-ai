"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Dialog, Field } from "@/components/ui";
import { api } from "@/lib/client/api";
import { Loadable, PageTitle, Table, Td, useAdminData } from "./shell";

type U = {
  id: string;
  email: string;
  display_name: string;
  role: "user" | "moderator" | "admin";
  status: "active" | "suspended";
  verified: boolean;
  mfa_enabled: boolean;
  daily_token_limit: number | null;
  created_at: string;
  last_login_at: string | null;
  tokens_30d: number;
};

export function AdminUsers() {
  const { t, te, fmtDate, fmtNum } = useI18n();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const params = new URLSearchParams({ page: String(page), ...(query ? { q: query } : {}) });
  const { data, error, loading, reload } = useAdminData<{ users: U[] }>(`/api/admin/users?${params}`);
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<U | null>(null);
  const [deleting, setDeleting] = useState<U | null>(null);

  useEffect(() => {
    const id = setTimeout(() => {
      setQuery(q.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(id);
  }, [q]);

  async function patch(u: U, body: Record<string, unknown>) {
    setMsg(null);
    try {
      await api(`/api/admin/users/${u.id}`, { method: "PATCH", json: body });
      await reload();
    } catch (e) {
      setMsg(te(e));
    }
  }

  const users = data?.users ?? [];
  return (
    <>
      <PageTitle>{t("admin.users")}</PageTitle>
      <input className="input max-w-md" type="search" placeholder={t("admin.u.search")} aria-label={t("admin.u.search")} value={q} onChange={(e) => setQ(e.target.value)} />
      {msg && <Alert>{msg}</Alert>}
      <Loadable loading={loading} error={error} hasData={!!data}>
        <Table
          head={[t("auth.email"), t("admin.u.role"), t("common.status"), t("admin.u.verified"), t("admin.u.mfa"), t("admin.u.tokens30"), t("admin.u.joined"), t("admin.u.lastLogin"), t("common.actions")]}
          empty={users.length === 0 && t("common.none")}
        >
          {users.map((u) => (
            <tr key={u.id}>
              <Td>
                <div className="font-medium break-all">{u.email}</div>
                {u.display_name && <div className="text-muted">{u.display_name}</div>}
              </Td>
              <Td>
                <select
                  className="input py-1"
                  aria-label={t("admin.u.role")}
                  value={u.role}
                  onChange={(e) => void patch(u, { role: e.target.value })}
                >
                  <option value="user">{t("admin.role.user")}</option>
                  <option value="moderator">{t("admin.role.moderator")}</option>
                  <option value="admin">{t("admin.role.admin")}</option>
                </select>
              </Td>
              <Td className={u.status === "suspended" ? "text-danger" : ""}>{t(u.status === "active" ? "admin.status.active" : "admin.status.suspended")}</Td>
              <Td>{u.verified ? t("common.yes") : t("common.no")}</Td>
              <Td>{u.mfa_enabled ? t("common.yes") : t("common.no")}</Td>
              <Td className="tabular-nums">{fmtNum(u.tokens_30d)}</Td>
              <Td className="whitespace-nowrap">{fmtDate(u.created_at, { dateStyle: "medium" })}</Td>
              <Td className="whitespace-nowrap">{u.last_login_at ? fmtDate(u.last_login_at) : t("common.never")}</Td>
              <Td>
                <div className="flex flex-wrap gap-1">
                  <button className="btn py-1 text-xs" onClick={() => void patch(u, { status: u.status === "active" ? "suspended" : "active" })}>
                    {u.status === "active" ? t("admin.u.suspend") : t("admin.u.activate")}
                  </button>
                  {!u.verified && (
                    <button className="btn py-1 text-xs" onClick={() => void patch(u, { verifyEmail: true })}>
                      {t("admin.u.verifyEmail")}
                    </button>
                  )}
                  <button className="btn py-1 text-xs" onClick={() => setEditing(u)}>
                    {t("admin.u.dailyLimit")}
                  </button>
                  <button className="btn btn-danger py-1 text-xs" onClick={() => setDeleting(u)}>
                    {t("common.delete")}
                  </button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
        <div className="flex justify-between">
          <button className="btn" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>{t("admin.previous")}</button>
          <button className="btn" disabled={users.length < 50} onClick={() => setPage((p) => p + 1)}>{t("admin.next")}</button>
        </div>
      </Loadable>
      {editing && <LimitDialog user={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
      <Dialog open={!!deleting} onClose={() => setDeleting(null)} title={t("admin.u.delete")}>
        {deleting && (
          <DeleteBody
            user={deleting}
            onDone={() => {
              setDeleting(null);
              void reload();
            }}
            onCancel={() => setDeleting(null)}
          />
        )}
      </Dialog>
    </>
  );
}

function LimitDialog({ user, onClose, onSaved }: { user: U; onClose: () => void; onSaved: () => void }) {
  const { t, te } = useI18n();
  const [v, setV] = useState(user.daily_token_limit === null ? "" : String(user.daily_token_limit));
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(`/api/admin/users/${user.id}`, { method: "PATCH", json: { dailyTokenLimit: v.trim() === "" ? null : Number(v) } });
      onSaved();
    } catch (e2) {
      setErr(te(e2));
    }
  }
  return (
    <Dialog open onClose={onClose} title={`${t("admin.u.dailyLimit")} — ${user.email}`}>
      <form onSubmit={save} className="space-y-4">
        <Field label={t("admin.u.dailyLimit")} hint={t("admin.u.limitHelp")}>
          <input className="input" type="number" min={0} step={1000} value={v} onChange={(e) => setV(e.target.value)} />
        </Field>
        {err && <Alert>{err}</Alert>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>{t("common.cancel")}</button>
          <button className="btn btn-primary">{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteBody({ user, onDone, onCancel }: { user: U; onDone: () => void; onCancel: () => void }) {
  const { t, te } = useI18n();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-4">
      <p>{t("admin.u.deleteConfirm", { email: user.email })}</p>
      {err && <Alert>{err}</Alert>}
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={onCancel}>{t("common.cancel")}</button>
        <button
          className="btn btn-danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api(`/api/admin/users/${user.id}`, { method: "DELETE" });
              onDone();
            } catch (e) {
              setErr(te(e));
              setBusy(false);
            }
          }}
        >
          {t("common.delete")}
        </button>
      </div>
    </div>
  );
}
