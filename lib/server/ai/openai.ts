import "server-only";
import type { ChatProvider, ChatRequest, ProviderConfig, StreamEvent } from "./types";
import { ProviderError, providerErrorFromStatus } from "./types";
import { readErrorDetail, sseData } from "./sse";

/**
 * OpenAI Chat Completions — also used for OpenAI-compatible servers
 * (Ollama, vLLM, LM Studio, OpenRouter, Groq, Mistral, Together, etc.).
 */
export function openaiBase(p: ProviderConfig): string {
  if (p.type === "openai") return (p.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  if (!p.baseUrl) throw new ProviderError("provider_not_configured", "base URL required");
  return p.baseUrl.replace(/\/+$/, "");
}

export function openaiHeaders(p: ProviderConfig): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  if (p.apiKey) h.authorization = `Bearer ${p.apiKey}`;
  else if (p.type === "openai") throw new ProviderError("provider_not_configured");
  return h;
}

export async function openaiFetch(p: ProviderConfig, path: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${openaiBase(p)}${path}`, { ...init, headers: { ...openaiHeaders(p), ...(init.headers as Record<string, string>) } });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ProviderError("provider_unreachable", (e as Error).message);
  }
  if (!res.ok) throw providerErrorFromStatus(res.status, await readErrorDetail(res));
  return res;
}

type Delta = { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; refusal?: string | null };
type Chunk = {
  choices?: { delta?: Delta; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
};

export const openaiProvider: ChatProvider = {
  async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
    const isOpenAI = req.provider.type === "openai";
    const messages = [
      { role: isOpenAI ? "developer" : "system", content: req.system },
      ...req.messages.map((m) => ({
        role: m.role,
        content:
          m.parts.length === 1 && m.parts[0].type === "text"
            ? m.parts[0].text
            : m.parts.map((p) =>
                p.type === "text"
                  ? { type: "text", text: p.text }
                  : { type: "image_url", image_url: { url: `data:${p.mime};base64,${p.data}` } },
              ),
      })),
    ];
    const payload: Record<string, unknown> = {
      model: req.model.modelId,
      messages,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (isOpenAI) payload.max_completion_tokens = req.maxTokens;
    else payload.max_tokens = req.maxTokens;
    if (req.model.supportsReasoning) payload.reasoning_effort = req.reasoning ? "high" : "low";

    const res = await openaiFetch(req.provider, "/chat/completions", {
      method: "POST",
      body: JSON.stringify(payload),
      signal: req.signal,
    });
    if (!res.body) throw new ProviderError("provider_unavailable", "empty body");

    let inputTokens = 0;
    let outputTokens = 0;
    let refused = false;
    for await (const data of sseData(res.body)) {
      if (data === "[DONE]") break;
      let chunk: Chunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      const delta = chunk.choices?.[0]?.delta;
      const reasoning = delta?.reasoning_content ?? delta?.reasoning;
      if (reasoning) yield { type: "reasoning", text: reasoning };
      if (delta?.content) yield { type: "text", text: delta.content };
      if (delta?.refusal) {
        refused = true;
        yield { type: "text", text: delta.refusal };
      }
      if (chunk.choices?.[0]?.finish_reason === "content_filter") refused = true;
      if (chunk.usage) {
        inputTokens = chunk.usage.prompt_tokens ?? inputTokens;
        outputTokens = chunk.usage.completion_tokens ?? outputTokens;
      }
    }
    if (refused) yield { type: "refusal" };
    yield { type: "usage", inputTokens, outputTokens };
  },

  async listModels(p: ProviderConfig) {
    const res = await openaiFetch(p, "/models", { method: "GET", signal: AbortSignal.timeout(20_000) });
    const json = (await res.json()) as { data?: { id: string }[] };
    return (json.data ?? []).map((m) => ({ id: m.id, name: m.id })).sort((a, b) => a.id.localeCompare(b.id));
  },
};

/** Image generation via the OpenAI Images API (or a compatible server). Returns PNG/JPEG bytes. */
export async function openaiGenerateImage(p: ProviderConfig, model: string, prompt: string, signal: AbortSignal) {
  const payload: Record<string, unknown> = { model, prompt, n: 1, size: "1024x1024" };
  if (model.startsWith("dall-e")) payload.response_format = "b64_json";
  const res = await openaiFetch(p, "/images/generations", { method: "POST", body: JSON.stringify(payload), signal });
  const json = (await res.json()) as {
    data?: { b64_json?: string; url?: string; revised_prompt?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const item = json.data?.[0];
  let bytes: Buffer | null = null;
  if (item?.b64_json) bytes = Buffer.from(item.b64_json, "base64");
  else if (item?.url && item.url.startsWith("https://")) {
    const img = await fetch(item.url, { signal });
    if (!img.ok) throw new ProviderError("provider_unavailable", "image download failed");
    bytes = Buffer.from(await img.arrayBuffer());
  }
  if (!bytes) throw new ProviderError("provider_bad_request", "no image returned");
  return { bytes, revisedPrompt: item?.revised_prompt, inputTokens: json.usage?.input_tokens ?? 0, outputTokens: json.usage?.output_tokens ?? 0 };
}

/** OpenAI moderation endpoint. Returns true when the input is flagged. */
export async function openaiModerate(p: ProviderConfig, input: string, signal: AbortSignal): Promise<boolean> {
  const res = await openaiFetch(p, "/moderations", {
    method: "POST",
    body: JSON.stringify({ model: "omni-moderation-latest", input: input.slice(0, 20_000) }),
    signal,
  });
  const json = (await res.json()) as { results?: { flagged?: boolean }[] };
  return Boolean(json.results?.some((r) => r.flagged));
}

/**
 * Speech-to-text through an OpenAI-style `/audio/transcriptions` endpoint (OpenAI, Groq,
 * LocalAI, faster-whisper servers…). `url` overrides the provider's base URL.
 */
export async function openaiTranscribe(
  target: { url: string; apiKey: string | null },
  model: string, audio: Buffer, mime: string, ext: string, lang: string, signal: AbortSignal,
) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: mime }), `speech.${ext}`);
  form.append("model", model);
  form.append("language", lang.slice(0, 2).toLowerCase());
  form.append("response_format", "json");
  let res: Response;
  try {
    res = await fetch(target.url, {
      method: "POST",
      body: form,
      headers: target.apiKey ? { authorization: `Bearer ${target.apiKey}` } : {},
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw e;
    throw new ProviderError("provider_unreachable", (e as Error).message);
  }
  if (res.status === 404 || res.status === 405) throw new ProviderError("transcription_unsupported", `${res.status} from ${target.url}`);
  if (!res.ok) throw providerErrorFromStatus(res.status, await readErrorDetail(res));
  const data = (await res.json().catch(() => ({}))) as { text?: string };
  if (typeof data.text !== "string") throw new ProviderError("provider_bad_request", "no text in transcription response");
  return { text: data.text.trim(), inputTokens: 0, outputTokens: 0 };
}
