"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Dialog, Field, Spinner, Toggle } from "@/components/ui";
import { api } from "@/lib/client/api";
import { Loadable, PageTitle, Table, Td, useAdminData } from "./shell";

type ProviderType = "anthropic" | "openai" | "google" | "openai_compatible";
type Provider = {
  id: string;
  type: ProviderType;
  name: string;
  baseUrl: string | null;
  enabled: boolean;
  key: { source: "stored" | "env" | "none" | "not_required"; envName: string | null; hint: string | null };
};
type Model = {
  id: string;
  provider_id: string;
  model_id: string;
  display_name: string;
  kind: "chat" | "image";
  enabled: boolean;
  is_default: boolean;
  supports_vision: boolean;
  supports_reasoning: boolean;
  supports_native_search: boolean;
  context_window: number;
  max_output_tokens: number;
  input_price_per_mtok: number;
  output_price_per_mtok: number;
  options: { server_fallback?: boolean };
};

const TYPE_LABEL: Record<ProviderType, string | null> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google Gemini", openai_compatible: null };

export function AdminProviders() {
  const { t } = useI18n();
  const { data, error, loading, reload } = useAdminData<{ providers: Provider[]; models: Model[] }>("/api/admin/providers");
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageTitle actions={<button className="btn btn-primary" onClick={() => setAdding(true)}>{t("admin.p.add")}</button>}>{t("admin.providers")}</PageTitle>
      <Loadable loading={loading} error={error} hasData={!!data}>
        {data && data.providers.length === 0 && <Alert kind="info">{t("admin.p.none")}</Alert>}
        {data?.providers.map((p) => (
          <ProviderCard key={p.id} provider={p} models={data.models.filter((m) => m.provider_id === p.id)} reload={reload} />
        ))}
      </Loadable>
      {adding && (
        <AddProviderDialog
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            void reload();
          }}
        />
      )}
    </>
  );
}

function KeyStatus({ p }: { p: Provider }) {
  const { t } = useI18n();
  if (p.key.source === "stored") return <span className="text-success">{t("admin.p.keyStored", { hint: p.key.hint ?? "" })}</span>;
  if (p.key.source === "env") return <span className="text-success">{t("admin.p.keyEnv", { name: p.key.envName ?? "" })}</span>;
  if (p.key.source === "not_required") return <span className="text-muted">{p.baseUrl}</span>;
  return <span className="text-warning">{t("admin.p.keyMissing")}{p.key.envName ? ` (${p.key.envName})` : ""}</span>;
}

function ProviderCard({ provider: p, models, reload }: { provider: Provider; models: Model[]; reload: () => Promise<void> }) {
  const { t, te } = useI18n();
  const [msg, setMsg] = useState<{ kind: "error" | "success" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [modelEdit, setModelEdit] = useState<Model | "new" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ kind: "error", text: te(e) });
    } finally {
      setBusy(null);
    }
  }

  type ChatCheck = { ok: boolean; model: string; error?: string; detail?: string };
  type TestResult = { ok: boolean; models?: { id: string; name: string }[]; error?: string; detail?: string; chat?: ChatCheck | null };
  const test = () =>
    run("test", async () => {
      const r = await api<TestResult>(`/api/admin/providers/${p.id}/models`);
      if (!r.ok) {
        setMsg({ kind: "error", text: te(r.error ?? "provider_unreachable") + (r.detail ? ` — ${r.detail}` : "") });
        return;
      }
      const listed = t("admin.p.testOk", { count: r.models?.length ?? 0 });
      if (r.chat && !r.chat.ok) {
        setMsg({
          kind: "error",
          text: `${listed} ${t("admin.p.testChatFail", { model: r.chat.model })} ${te(r.chat.error ?? "provider_unreachable")}${r.chat.detail ? ` — ${r.chat.detail}` : ""}`,
        });
      } else {
        setMsg({ kind: "success", text: r.chat ? `${listed} ${t("admin.p.testChatOk", { model: r.chat.model })}` : listed });
      }
    });

  const importModels = () =>
    run("import", async () => {
      const r = await api<TestResult>(`/api/admin/providers/${p.id}/models?chat=0`);
      if (!r.ok) {
        setMsg({ kind: "error", text: te(r.error ?? "provider_unreachable") + (r.detail ? ` — ${r.detail}` : "") });
        return;
      }
      const res = await api<{ imported: number }>(`/api/admin/providers/${p.id}/models`, { json: { import: r.models ?? [] } });
      setMsg({ kind: "success", text: t("admin.p.imported", { count: res.imported }) });
      await reload();
    });

  return (
    <section className="card p-5 space-y-4" aria-labelledby={`prov-${p.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`prov-${p.id}`} className="font-semibold">
            {p.name} <span className="text-sm font-normal text-muted">· {TYPE_LABEL[p.type] ?? t("admin.p.typeCompatible")}</span>
          </h3>
          {p.baseUrl && <div className="text-sm text-muted break-all">{p.baseUrl}</div>}
          <div className="text-sm">
            <KeyStatus p={p} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Toggle
            checked={p.enabled}
            label={t("common.enabled")}
            onChange={(v) => run("enabled", async () => {
              await api(`/api/admin/providers/${p.id}`, { method: "PATCH", json: { enabled: v } });
              await reload();
            })}
          />
          <button className="btn" disabled={!!busy} onClick={test}>{busy === "test" ? <Spinner /> : t("admin.p.test")}</button>
          <button className="btn" disabled={!!busy} onClick={importModels}>{busy === "import" ? <Spinner /> : t("admin.p.fetchModels")}</button>
          <button className="btn" onClick={() => setKeyOpen(true)}>{t("admin.p.keyUpdate")}</button>
          <button className="btn btn-danger" onClick={() => setConfirmDelete(true)}>{t("common.delete")}</button>
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold">{t("admin.m.title")}</h4>
          <button className="btn py-1 text-xs" onClick={() => setModelEdit("new")}>{t("admin.m.add")}</button>
        </div>
        <p className="text-xs text-muted">{t("admin.m.disabledHint")}</p>
        <Table
          head={[t("admin.m.displayName"), t("admin.m.kind"), t("common.enabled"), t("admin.m.default"), t("admin.m.priceIn"), t("admin.m.priceOut"), t("common.actions")]}
          empty={models.length === 0 && t("admin.m.none")}
        >
          {models.map((m) => (
            <tr key={m.id}>
              <Td>
                <div className="font-medium">{m.display_name}</div>
                <div className="font-mono text-xs text-muted break-all">{m.model_id}</div>
              </Td>
              <Td>{m.kind === "chat" ? t("admin.m.kindChat") : t("admin.m.kindImage")}</Td>
              <Td>
                <Toggle
                  checked={m.enabled}
                  label={t("common.enabled")}
                  onChange={(v) => run("m", async () => {
                    await api(`/api/admin/models/${m.id}`, { method: "PATCH", json: { enabled: v } });
                    await reload();
                  })}
                />
              </Td>
              <Td>
                {m.kind === "chat" &&
                  (m.is_default ? (
                    <span className="text-success">{t("admin.m.default")}</span>
                  ) : (
                    <button
                      className="btn py-1 text-xs"
                      onClick={() => run("m", async () => {
                        await api(`/api/admin/models/${m.id}`, { method: "PATCH", json: { isDefault: true, enabled: true } });
                        await reload();
                      })}
                    >
                      {t("admin.m.setDefault")}
                    </button>
                  ))}
              </Td>
              <Td className="tabular-nums">{m.input_price_per_mtok}</Td>
              <Td className="tabular-nums">{m.output_price_per_mtok}</Td>
              <Td>
                <div className="flex gap-1">
                  <button className="btn py-1 text-xs" onClick={() => setModelEdit(m)}>{t("common.edit")}</button>
                  <button
                    className="btn btn-danger py-1 text-xs"
                    onClick={() => {
                      if (window.confirm(t("admin.m.deleteConfirm", { name: m.display_name })))
                        void run("m", async () => {
                          await api(`/api/admin/models/${m.id}`, { method: "DELETE" });
                          await reload();
                        });
                    }}
                  >
                    {t("common.delete")}
                  </button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      </div>

      {keyOpen && <KeyDialog provider={p} onClose={() => setKeyOpen(false)} onSaved={() => { setKeyOpen(false); void reload(); }} />}
      {modelEdit && (
        <ModelDialog
          providerId={p.id}
          providerType={p.type}
          model={modelEdit === "new" ? null : modelEdit}
          onClose={() => setModelEdit(null)}
          onSaved={() => {
            setModelEdit(null);
            void reload();
          }}
        />
      )}
      <Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)} title={t("common.delete")}>
        <p>{t("admin.p.deleteConfirm")}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn" onClick={() => setConfirmDelete(false)}>{t("common.cancel")}</button>
          <button
            className="btn btn-danger"
            onClick={() => run("delete", async () => {
              await api(`/api/admin/providers/${p.id}`, { method: "DELETE" });
              setConfirmDelete(false);
              await reload();
            })}
          >
            {t("common.delete")}
          </button>
        </div>
      </Dialog>
    </section>
  );
}

function AddProviderDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const { t, te } = useI18n();
  const [type, setType] = useState<ProviderType>("anthropic");
  const [name, setName] = useState("Anthropic");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api("/api/admin/providers", { json: { type, name, baseUrl: baseUrl || null, apiKey: apiKey || null } });
      onAdded();
    } catch (e2) {
      setErr(te(e2));
      setBusy(false);
    }
  }
  return (
    <Dialog open onClose={onClose} title={t("admin.p.add")}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t("admin.p.type")}>
          <select
            className="input"
            value={type}
            onChange={(e) => {
              const v = e.target.value as ProviderType;
              setType(v);
              setName(TYPE_LABEL[v] ?? t("admin.p.typeCompatible"));
            }}
          >
            {(Object.keys(TYPE_LABEL) as ProviderType[]).map((k) => (
              <option key={k} value={k}>{TYPE_LABEL[k] ?? t("admin.p.typeCompatible")}</option>
            ))}
          </select>
        </Field>
        <Field label={t("admin.p.name")}>
          <input className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {type === "openai_compatible" && (
          <Field label={t("admin.p.baseUrl")} hint={t("admin.p.baseUrlHelp")}>
            <input className="input" type="url" required placeholder="https://host/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </Field>
        )}
        <Field label={t("admin.p.apiKey")} hint={t("admin.p.apiKeyHelp")}>
          <input className="input" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </Field>
        {err && <Alert>{err}</Alert>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>{t("common.cancel")}</button>
          <button className="btn btn-primary" disabled={busy}>{t("common.add")}</button>
        </div>
      </form>
    </Dialog>
  );
}

function KeyDialog({ provider, onClose, onSaved }: { provider: Provider; onClose: () => void; onSaved: () => void }) {
  const { t, te } = useI18n();
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl ?? "");
  const [err, setErr] = useState<string | null>(null);
  async function patch(json: Record<string, unknown>) {
    setErr(null);
    try {
      await api(`/api/admin/providers/${provider.id}`, { method: "PATCH", json });
      onSaved();
    } catch (e) {
      setErr(te(e));
    }
  }
  return (
    <Dialog open onClose={onClose} title={`${t("admin.p.keyUpdate")} — ${provider.name}`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const json: Record<string, unknown> = {};
          if (apiKey.trim()) json.apiKey = apiKey.trim();
          if (provider.type === "openai_compatible") json.baseUrl = baseUrl.trim() || null;
          void patch(json);
        }}
      >
        <p className="text-sm"><KeyStatus p={provider} /></p>
        {provider.type === "openai_compatible" && (
          <Field label={t("admin.p.baseUrl")} hint={t("admin.p.baseUrlHelp")}>
            <input className="input" type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </Field>
        )}
        <Field label={t("admin.p.apiKey")} hint={t("admin.p.apiKeyHelp")}>
          <input className="input" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </Field>
        {err && <Alert>{err}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          {provider.key.source === "stored" && (
            <button type="button" className="btn btn-danger me-auto" onClick={() => void patch({ clearKey: true })}>
              {t("admin.p.clearKey")}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>{t("common.cancel")}</button>
          <button className="btn btn-primary">{t("admin.p.saveKey")}</button>
        </div>
      </form>
    </Dialog>
  );
}

function ModelDialog({ providerId, providerType, model, onClose, onSaved }: { providerId: string; providerType: ProviderType; model: Model | null; onClose: () => void; onSaved: () => void }) {
  const { t, te } = useI18n();
  const [f, setF] = useState({
    modelId: model?.model_id ?? "",
    displayName: model?.display_name ?? "",
    kind: model?.kind ?? "chat",
    enabled: model?.enabled ?? true,
    supportsVision: model?.supports_vision ?? false,
    supportsReasoning: model?.supports_reasoning ?? false,
    supportsNativeSearch: model?.supports_native_search ?? false,
    contextWindow: model?.context_window ?? 128000,
    maxOutputTokens: model?.max_output_tokens ?? 8192,
    inputPricePerMtok: model?.input_price_per_mtok ?? 0,
    outputPricePerMtok: model?.output_price_per_mtok ?? 0,
    serverFallback: model?.options?.server_fallback ?? false,
  });
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      if (model) await api(`/api/admin/models/${model.id}`, { method: "PATCH", json: f });
      else await api(`/api/admin/providers/${providerId}/models`, { json: f });
      onSaved();
    } catch (e2) {
      setErr(te(e2));
    }
  }
  const num = (k: "contextWindow" | "maxOutputTokens" | "inputPricePerMtok" | "outputPricePerMtok", label: string, step = "1") => (
    <Field label={label}>
      <input className="input" type="number" min={0} step={step} required value={f[k]} onChange={(e) => set(k, Number(e.target.value))} />
    </Field>
  );
  return (
    <Dialog open onClose={onClose} title={model ? model.display_name : t("admin.m.add")} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("admin.m.modelId")}>
            <input className="input font-mono" required maxLength={200} value={f.modelId} onChange={(e) => set("modelId", e.target.value)} />
          </Field>
          <Field label={t("admin.m.displayName")}>
            <input className="input" required maxLength={120} value={f.displayName} onChange={(e) => set("displayName", e.target.value)} />
          </Field>
          <Field label={t("admin.m.kind")}>
            <select className="input" value={f.kind} onChange={(e) => set("kind", e.target.value as "chat" | "image")}>
              <option value="chat">{t("admin.m.kindChat")}</option>
              <option value="image">{t("admin.m.kindImage")}</option>
            </select>
          </Field>
          {num("contextWindow", t("admin.m.context"))}
          {num("maxOutputTokens", t("admin.m.maxOutput"))}
          {num("inputPricePerMtok", t("admin.m.priceIn"), "0.0001")}
          {num("outputPricePerMtok", t("admin.m.priceOut"), "0.0001")}
        </div>
        <div className="space-y-2">
          <Toggle checked={f.enabled} onChange={(v) => set("enabled", v)} label={t("common.enabled")} />
          <Toggle checked={f.supportsVision} onChange={(v) => set("supportsVision", v)} label={t("admin.m.vision")} />
          <Toggle checked={f.supportsReasoning} onChange={(v) => set("supportsReasoning", v)} label={t("admin.m.reasoning")} />
          <Toggle checked={f.supportsNativeSearch} onChange={(v) => set("supportsNativeSearch", v)} label={t("admin.m.nativeSearch")} />
          {providerType === "anthropic" && (
            <Toggle checked={f.serverFallback} onChange={(v) => set("serverFallback", v)} label={t("admin.m.serverFallback")} description={t("admin.m.serverFallbackHelp")} />
          )}
        </div>
        {err && <Alert>{err}</Alert>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>{t("common.cancel")}</button>
          <button className="btn btn-primary">{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}
