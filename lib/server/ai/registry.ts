import "server-only";
import { decryptString } from "../crypto";
import { env } from "../env";
import { asSystem, many, one, type Tx } from "../db";
import type { ChatProvider, ModelConfig, ProviderConfig, ProviderType } from "./types";
import { anthropicProvider } from "./anthropic";
import { openaiProvider } from "./openai";
import { googleProvider } from "./google";

export const ENV_KEY_NAMES: Record<ProviderType, string | null> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
  openai_compatible: null,
};

export type ProviderRow = {
  id: string;
  type: ProviderType;
  name: string;
  base_url: string | null;
  api_key_enc: string | null;
  api_key_hint: string | null;
  enabled: boolean;
};

export type KeyStatus = { source: "stored" | "env" | "none" | "not_required"; envName: string | null; hint: string | null };

/** Server-side env key for a provider type (Gemini also accepts the older GOOGLE_API_KEY). */
function envKey(type: ProviderType): { name: string | null; value: string | null } {
  const e = env();
  if (type === "google") {
    if (e.GEMINI_API_KEY) return { name: "GEMINI_API_KEY", value: e.GEMINI_API_KEY };
    if (e.GOOGLE_API_KEY) return { name: "GOOGLE_API_KEY", value: e.GOOGLE_API_KEY };
    return { name: "GEMINI_API_KEY", value: null };
  }
  const name = ENV_KEY_NAMES[type];
  return { name, value: name ? ((e[name as "ANTHROPIC_API_KEY"] as string | undefined) ?? null) : null };
}

export function keyStatus(p: ProviderRow): KeyStatus {
  const { name: envName, value } = envKey(p.type);
  if (p.api_key_enc) return { source: "stored", envName, hint: p.api_key_hint };
  if (envName && value) return { source: "env", envName, hint: null };
  // Self-hosted OpenAI-compatible servers (e.g. local Ollama) may not need a key.
  if (p.type === "openai_compatible" && p.base_url) return { source: "not_required", envName: null, hint: null };
  return { source: "none", envName, hint: null };
}

export function isUsable(p: ProviderRow): boolean {
  return p.enabled && keyStatus(p).source !== "none";
}

export function toProviderConfig(p: ProviderRow): ProviderConfig {
  let apiKey: string | null = null;
  if (p.api_key_enc) apiKey = decryptString(p.api_key_enc);
  else apiKey = envKey(p.type).value;
  return { id: p.id, type: p.type, name: p.name, baseUrl: p.base_url, apiKey };
}

export type ModelRow = {
  id: string; provider_id: string; model_id: string; display_name: string; kind: "chat" | "image"; enabled: boolean;
  is_default: boolean; supports_vision: boolean; supports_reasoning: boolean; supports_native_search: boolean;
  supports_documents: boolean; context_window: number; max_output_tokens: number; input_price_per_mtok: number;
  output_price_per_mtok: number; options: Record<string, unknown>; sort_order: number;
};

export function toModelConfig(m: ModelRow): ModelConfig {
  return {
    id: m.id, providerId: m.provider_id, modelId: m.model_id, displayName: m.display_name, kind: m.kind,
    supportsVision: m.supports_vision, supportsReasoning: m.supports_reasoning, supportsNativeSearch: m.supports_native_search,
    supportsDocuments: m.supports_documents, contextWindow: m.context_window, maxOutputTokens: m.max_output_tokens,
    inputPricePerMtok: Number(m.input_price_per_mtok), outputPricePerMtok: Number(m.output_price_per_mtok), options: m.options ?? {},
  };
}

export function providerImpl(type: ProviderType): ChatProvider {
  switch (type) {
    case "anthropic":
      return anthropicProvider;
    case "google":
      return googleProvider;
    case "openai":
    case "openai_compatible":
      return openaiProvider;
  }
}

/** Public model info exposed to signed-in users (no credentials, no provider internals). */
export type PublicModel = {
  id: string; name: string; provider: string; providerType: ProviderType; kind: "chat" | "image"; isDefault: boolean;
  vision: boolean; reasoning: boolean; nativeSearch: boolean;
};

/** Models that are enabled AND whose provider is enabled and actually has credentials. */
export async function availableModels(tx?: Tx): Promise<PublicModel[]> {
  const run = async (t: Tx) => {
    const providers = await many<ProviderRow>(t, "SELECT * FROM providers WHERE enabled");
    const usable = new Map(providers.filter(isUsable).map((p) => [p.id, p]));
    if (!usable.size) return [];
    const models = await many<ModelRow>(
      t,
      "SELECT * FROM models WHERE enabled AND provider_id = ANY($1) ORDER BY sort_order, display_name",
      [[...usable.keys()]],
    );
    return models.map((m) => {
      const p = usable.get(m.provider_id)!;
      return {
        id: m.id, name: m.display_name, provider: p.name, providerType: p.type, kind: m.kind, isDefault: m.is_default,
        vision: m.supports_vision, reasoning: m.supports_reasoning, nativeSearch: m.supports_native_search,
      };
    });
  };
  return tx ? run(tx) : asSystem(run);
}

/** Resolve a model for use. Throws codes the client can translate. */
export async function resolveModel(modelId: string | null | undefined, kind: "chat" | "image") {
  return asSystem(async (tx) => {
    let m: ModelRow | null = null;
    if (modelId) m = await one<ModelRow>(tx, "SELECT * FROM models WHERE id = $1 AND kind = $2 AND enabled", [modelId, kind]);
    if (!m && !modelId) {
      m = await one<ModelRow>(
        tx,
        `SELECT m.* FROM models m JOIN providers p ON p.id = m.provider_id
          WHERE m.kind = $1 AND m.enabled AND p.enabled ORDER BY m.is_default DESC, m.sort_order LIMIT 1`,
        [kind],
      );
    }
    if (!m) return null;
    const p = await one<ProviderRow>(tx, "SELECT * FROM providers WHERE id = $1", [m.provider_id]);
    if (!p || !isUsable(p)) return null;
    return { model: toModelConfig(m), provider: toProviderConfig(p), providerRow: p };
  });
}

export function estimateCost(m: ModelConfig, inputTokens: number, outputTokens: number): number {
  return (inputTokens * m.inputPricePerMtok + outputTokens * m.outputPricePerMtok) / 1_000_000;
}
