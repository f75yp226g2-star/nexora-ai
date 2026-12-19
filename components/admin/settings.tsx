"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Field, Toggle } from "@/components/ui";
import { api } from "@/lib/client/api";
import type { DictKey } from "@/lib/i18n";
import { Loadable, PageTitle, useAdminData } from "./shell";
import { BrandContext, AssistantAvatar } from "@/components/brand-mark";
import { EDITIONS, type PublicEdition } from "@/lib/editions";

type Settings = {
  features: Record<"registration_open" | "web_search" | "image_generation" | "file_upload" | "voice" | "memory" | "guest_access", boolean>;
  limits: Record<"default_daily_tokens" | "requests_per_minute" | "daily_image_generations" | "max_upload_mb" | "max_files_per_message", number>;
  moderation: { blocked_terms: string[]; provider_moderation: boolean };
  search: { provider: "auto" | "tavily" | "brave" | "native"; max_results: number };
};

const LIMIT_BOUNDS: Record<keyof Settings["limits"], [number, number]> = {
  default_daily_tokens: [0, 1_000_000_000],
  requests_per_minute: [1, 10_000],
  daily_image_generations: [0, 10_000],
  max_upload_mb: [1, 100],
  max_files_per_message: [1, 20],
};

export function AdminSettings() {
  const { t, te } = useI18n();
  const { data, error, loading } = useAdminData<{ settings: Settings; searchBackends: string[] }>("/api/admin/settings");
  const [s, setS] = useState<Settings | null>(null);
  const [terms, setTerms] = useState("");
  const [msg, setMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data) {
      setS(data.settings);
      setTerms(data.settings.moderation.blocked_terms.join("\n"));
    }
  }, [data]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!s) return;
    setBusy(true);
    setMsg(null);
    const payload: Settings = {
      ...s,
      moderation: { ...s.moderation, blocked_terms: terms.split("\n").map((x) => x.trim()).filter(Boolean) },
    };
    try {
      const r = await api<{ settings: Settings }>("/api/admin/settings", { method: "PUT", json: payload });
      setS(r.settings);
      setTerms(r.settings.moderation.blocked_terms.join("\n"));
      setMsg({ kind: "success", text: t("common.saved") });
    } catch (e2) {
      setMsg({ kind: "error", text: te(e2) });
    } finally {
      setBusy(false);
    }
  }

  const backends = data?.searchBackends ?? [];
  return (
    <>
      <PageTitle>{t("admin.settings")}</PageTitle>
      <BrandIconSection />
      <EditionsSection />
      <Loadable loading={loading} error={error} hasData={!!s}>
        {s && (
          <form onSubmit={save} className="space-y-6">
            <section className="card p-5 space-y-3">
              <h3 className="font-semibold">{t("admin.s.features")}</h3>
              {(Object.keys(s.features) as (keyof Settings["features"])[]).map((k) => (
                <Toggle
                  key={k}
                  checked={s.features[k]}
                  label={t(`admin.s.f.${k}` as DictKey)}
                  onChange={(v) => setS({ ...s, features: { ...s.features, [k]: v } })}
                />
              ))}
            </section>

            <section className="card p-5 space-y-3">
              <h3 className="font-semibold">{t("admin.s.limits")}</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                {(Object.keys(s.limits) as (keyof Settings["limits"])[]).map((k) => (
                  <Field key={k} label={t(`admin.s.l.${k}` as DictKey)}>
                    <input
                      className="input"
                      type="number"
                      required
                      min={LIMIT_BOUNDS[k][0]}
                      max={LIMIT_BOUNDS[k][1]}
                      step={1}
                      value={s.limits[k]}
                      onChange={(e) => setS({ ...s, limits: { ...s.limits, [k]: Number(e.target.value) } })}
                    />
                  </Field>
                ))}
              </div>
            </section>

            <section className="card p-5 space-y-3">
              <h3 className="font-semibold">{t("admin.s.moderation")}</h3>
              <Field label={t("admin.s.blockedTerms")} hint={t("admin.s.blockedTermsHelp")}>
                <textarea className="input min-h-28 font-mono text-sm" value={terms} onChange={(e) => setTerms(e.target.value)} />
              </Field>
              <Toggle
                checked={s.moderation.provider_moderation}
                label={t("admin.s.providerModeration")}
                description={t("admin.s.providerModerationHelp")}
                onChange={(v) => setS({ ...s, moderation: { ...s.moderation, provider_moderation: v } })}
              />
            </section>

            <section className="card p-5 space-y-3">
              <h3 className="font-semibold">{t("admin.s.search")}</h3>
              <Alert kind={backends.length ? "info" : "warning"}>
                {backends.length ? t("admin.s.searchConfigured", { list: backends.join(", ") }) : t("admin.s.searchNone")}
              </Alert>
              <p className="text-sm text-muted">{t("admin.s.searchKeys")}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("admin.s.searchProvider")}>
                  <select className="input" value={s.search.provider} onChange={(e) => setS({ ...s, search: { ...s.search, provider: e.target.value as Settings["search"]["provider"] } })}>
                    <option value="auto">{t("admin.s.searchAuto")}</option>
                    <option value="native">{t("admin.s.searchNative")}</option>
                    <option value="tavily">Tavily</option>
                    <option value="brave">Brave Search</option>
                  </select>
                </Field>
                <Field label={t("admin.s.maxResults")}>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={10}
                    required
                    value={s.search.max_results}
                    onChange={(e) => setS({ ...s, search: { ...s.search, max_results: Number(e.target.value) } })}
                  />
                </Field>
              </div>
            </section>

            {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
            <button className="btn btn-primary" disabled={busy}>{t("common.save")}</button>
          </form>
        )}
      </Loadable>
    </>
  );
}

/** Assistant icon shown next to replies: upload (SVG/PNG/WebP/JPEG, ≤256 KB) or reset to the built-in emblem. */
function BrandIconSection() {
  const { t, te } = useI18n();
  const [icon, setIcon] = useState<string | null | undefined>(undefined);
  const [msg, setMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    api<{ assistantIcon: string | null }>("/api/admin/brand").then((r) => setIcon(r.assistantIcon)).catch((e) => setMsg({ kind: "error", text: te(e) }));
  }, [te]);

  const upload = async (file: File) => {
    setMsg(null);
    const mime = file.type === "image/jpg" ? "image/jpeg" : file.type;
    if (!["image/svg+xml", "image/png", "image/webp", "image/jpeg"].includes(mime) || file.size > 256 * 1024) {
      setMsg({ kind: "error", text: t("errors.brand_icon_invalid") });
      return;
    }
    setBusy(true);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
      });
      const res = await api<{ assistantIcon: string | null }>("/api/admin/brand", { method: "PUT", json: { mime, data } });
      setIcon(res.assistantIcon);
      setMsg({ kind: "success", text: t("common.saved") });
    } catch (e) {
      setMsg({ kind: "error", text: te(e) });
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    setBusy(true);
    try {
      const res = await api<{ assistantIcon: string | null }>("/api/admin/brand", { method: "DELETE" });
      setIcon(res.assistantIcon);
      setMsg({ kind: "success", text: t("common.saved") });
    } catch (e) {
      setMsg({ kind: "error", text: te(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card mb-6 space-y-3 p-5">
      <h3 className="font-semibold">{t("admin.brand.title")}</h3>
      <p className="text-sm text-muted">{t("admin.brand.help")}</p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-3 rounded-xl border border-line bg-soft px-3 py-2" aria-label={t("admin.brand.current")}>
          {icon !== undefined && (
            <BrandContext.Provider value={{ assistantIcon: icon }}>
              <AssistantAvatar key={icon ?? "default"} size={40} />
            </BrandContext.Provider>
          )}
          <span className="text-sm text-muted">{icon ? t("admin.brand.custom") : t("admin.brand.default")}</span>
        </div>
        <input ref={input} type="file" hidden accept=".svg,.png,.webp,.jpg,.jpeg,image/svg+xml,image/png,image/webp,image/jpeg"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
        <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()}>{t("admin.brand.upload")}</button>
        {icon?.startsWith("/api/brand/icon") && <button type="button" className="btn btn-ghost" disabled={busy} onClick={reset}>{t("admin.brand.reset")}</button>}
      </div>
    </section>
  );
}

type EditionsData = {
  map: Record<string, string | null>;
  editions: PublicEdition[];
  models: { id: string; name: string; provider: string }[];
};

/** Map each NEXORA edition to a real chat model, or leave it on the platform default. */
function EditionsSection() {
  const { t, te } = useI18n();
  const { data, error, loading } = useAdminData<EditionsData>("/api/admin/editions");
  const [map, setMap] = useState<Record<string, string | null>>({});
  const [msg, setMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setMap(data.map);
  }, [data]);
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const clean = Object.fromEntries(EDITIONS.map((id) => [id, map[id] || null]));
      const r = await api<{ map: Record<string, string | null> }>("/api/admin/editions", { method: "PUT", json: clean });
      setMap(r.map);
      setMsg({ kind: "success", text: t("common.saved") });
    } catch (e) {
      setMsg({ kind: "error", text: te(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card mb-6 space-y-3 p-5">
      <h3 className="font-semibold">{t("admin.editions.title")}</h3>
      <p className="text-sm text-muted">{t("admin.editions.help")}</p>
      <Loadable loading={loading} error={error} hasData={!!data}>
        {data && (
          <div className="space-y-3">
            {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
            <div className="grid gap-3 sm:grid-cols-2">
              {EDITIONS.map((id) => (
                <Field key={id} label={`NEXORA ${id}`}>
                  <select className="input" value={map[id] ?? ""} onChange={(e) => setMap({ ...map, [id]: e.target.value || null })}>
                    <option value="">{t("admin.editions.useDefault")}</option>
                    {data.models.map((m) => (
                      <option key={m.id} value={m.id}>{m.name} · {m.provider}</option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <div className="flex justify-end">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{t("common.save")}</button>
            </div>
          </div>
        )}
      </Loadable>
    </section>
  );
}
