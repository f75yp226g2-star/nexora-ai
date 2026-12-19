import "server-only";

export type ProviderType = "anthropic" | "openai" | "google" | "openai_compatible";

export type ProviderConfig = {
  id: string;
  type: ProviderType;
  name: string;
  baseUrl: string | null;
  apiKey: string | null;
};

export type ModelConfig = {
  id: string;
  providerId: string;
  modelId: string;
  displayName: string;
  kind: "chat" | "image";
  supportsVision: boolean;
  supportsReasoning: boolean;
  supportsNativeSearch: boolean;
  supportsDocuments: boolean;
  contextWindow: number;
  maxOutputTokens: number;
  inputPricePerMtok: number;
  outputPricePerMtok: number;
  options: Record<string, unknown>;
};

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mime: string; data: string /* base64 */ };

export type ChatMessage = { role: "user" | "assistant"; parts: ContentPart[] };

export type Source = { title: string; url: string; snippet?: string };

export type ChatRequest = {
  provider: ProviderConfig;
  model: ModelConfig;
  system: string;
  messages: ChatMessage[];
  reasoning: boolean;
  nativeSearch: boolean;
  maxTokens: number;
  signal: AbortSignal;
  userId: string;
};

export type StreamEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "sources"; sources: Source[] }
  | { type: "usage"; inputTokens: number; outputTokens: number }
  | { type: "refusal" };

export interface ChatProvider {
  stream(req: ChatRequest): AsyncGenerator<StreamEvent>;
  listModels(p: ProviderConfig): Promise<{ id: string; name: string }[]>;
}

/** Provider failures normalized to client-translatable codes. */
export class ProviderError extends Error {
  constructor(
    public code:
      | "provider_auth"
      | "provider_rate_limited"
      | "provider_quota_exceeded"
      | "provider_bad_request"
      | "provider_unavailable"
      | "provider_unreachable"
      | "provider_not_configured"
      | "image_blocked"
      | "image_no_output"
      | "transcription_unsupported"
      | "tts_timeout"
      | "tts_no_audio",
    public detail = "",
  ) {
    super(`${code}${detail ? `: ${detail}` : ""}`);
  }
}

export function providerErrorFromStatus(status: number, detail = ""): ProviderError {
  if (status === 401 || status === 403) return new ProviderError("provider_auth", detail);
  if (status === 429) return new ProviderError("provider_rate_limited", detail);
  if (status >= 500) return new ProviderError("provider_unavailable", detail);
  return new ProviderError("provider_bad_request", detail);
}
