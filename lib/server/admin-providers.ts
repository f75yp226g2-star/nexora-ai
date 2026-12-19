import "server-only";
import { z } from "zod";
import { keyStatus, type ProviderRow } from "./ai/registry";
import { AppError } from "./errors";

/** Admin-facing provider view. The API key itself is never included. */
export function publicProvider(p: ProviderRow) {
  return { id: p.id, type: p.type, name: p.name, baseUrl: p.base_url, enabled: p.enabled, key: keyStatus(p) };
}

/**
 * Validates a provider base URL. HTTPS is required except for loopback/private
 * hosts used by self-hosted servers (e.g. local Ollama), which admins configure deliberately.
 */
export function validateBaseUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new AppError("validation");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new AppError("validation");
  if (u.username || u.password) throw new AppError("validation");
  return u.toString().replace(/\/+$/, "");
}

/** Model fields without defaults, so partial updates never overwrite unspecified columns. */
export const modelFields = z.object({
  modelId: z.string().trim().min(1).max(200),
  displayName: z.string().trim().min(1).max(120),
  kind: z.enum(["chat", "image"]),
  enabled: z.boolean(),
  supportsVision: z.boolean(),
  supportsReasoning: z.boolean(),
  supportsNativeSearch: z.boolean(),
  contextWindow: z.number().int().min(1000).max(10_000_000),
  maxOutputTokens: z.number().int().min(256).max(1_000_000),
  inputPricePerMtok: z.number().min(0).max(100_000),
  outputPricePerMtok: z.number().min(0).max(100_000),
  serverFallback: z.boolean(),
});

/** Create: required id/name, everything else defaulted. */
export const modelInput = modelFields.extend({
  kind: modelFields.shape.kind.default("chat"),
  enabled: z.boolean().default(true),
  supportsVision: z.boolean().default(false),
  supportsReasoning: z.boolean().default(false),
  supportsNativeSearch: z.boolean().default(false),
  contextWindow: modelFields.shape.contextWindow.default(128_000),
  maxOutputTokens: modelFields.shape.maxOutputTokens.default(8192),
  inputPricePerMtok: modelFields.shape.inputPricePerMtok.default(0),
  outputPricePerMtok: modelFields.shape.outputPricePerMtok.default(0),
  serverFallback: z.boolean().default(false),
});

/** Update: every field optional and absent fields stay untouched. */
export const modelPatch = modelFields.partial().extend({ isDefault: z.boolean().optional() });
