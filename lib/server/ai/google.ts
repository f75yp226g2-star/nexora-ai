import "server-only";
import { ApiError, GoogleGenAI, type Content, type GenerateContentConfig, type Part } from "@google/genai";
import type { ChatProvider, ChatRequest, ProviderConfig, Source, StreamEvent } from "./types";
import { ProviderError } from "./types";

/**
 * Google Gemini through the official Google Gen AI SDK (@google/genai), using the
 * Gemini Developer API (API key), never Vertex AI.
 *
 * Cost safety: requests go to exactly the model the admin enabled. We never set
 * `modelSelectionConfig`, `routingConfig` or `serviceTier`, and never retry on another
 * model, so the SDK cannot move a conversation to a different (possibly paid) model.
 */
function client(p: ProviderConfig): GoogleGenAI {
  if (!p.apiKey) throw new ProviderError("provider_not_configured");
  return new GoogleGenAI({
    vertexai: false,
    apiKey: p.apiKey,
    // A custom base URL is only for tests or a self-hosted gateway; default is Google's endpoint.
    ...(p.baseUrl ? { httpOptions: { baseUrl: p.baseUrl } } : {}),
  });
}

type GError = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: { "@type"?: string; reason?: string; retryDelay?: string; violations?: { quotaId?: string; quotaMetric?: string }[] }[];
  };
};

/**
 * Maps a Gemini API failure to a code the UI translates. Quota failures are split:
 * per-minute limits → "provider_rate_limited" (try again shortly);
 * daily / free-tier / billing limits → "provider_quota_exceeded" (try again later).
 */
export function geminiError(status: number, message: string): ProviderError {
  let body: GError = {};
  try {
    body = JSON.parse(message) as GError;
  } catch {
    /* plain text */
  }
  const err = body.error ?? {};
  const details = err.details ?? [];
  const detail = (err.message || message || "").slice(0, 500);
  const reasons = details.map((d) => d.reason ?? "");
  if (reasons.includes("API_KEY_INVALID") || status === 401 || status === 403) return new ProviderError("provider_auth", detail);
  if (status === 429 || err.status === "RESOURCE_EXHAUSTED") {
    const quotaIds = details.flatMap((d) => d.violations ?? []).map((v) => `${v.quotaId ?? ""} ${v.quotaMetric ?? ""}`);
    const retry = details.find((d) => d.retryDelay)?.retryDelay;
    const extra = retry ? ` (retry after ${retry})` : "";
    const perMinuteOnly = quotaIds.length > 0 && quotaIds.every((q) => /PerMinute/i.test(q));
    return new ProviderError(perMinuteOnly ? "provider_rate_limited" : "provider_quota_exceeded", detail + extra);
  }
  if (status >= 500) return new ProviderError("provider_unavailable", detail);
  return new ProviderError("provider_bad_request", detail);
}

export function mapError(e: unknown): never {
  if (e instanceof ProviderError) throw e;
  if (e instanceof ApiError) throw geminiError(e.status, e.message);
  const err = e as Error;
  if (err?.name === "AbortError") throw e;
  throw new ProviderError("provider_unreachable", err?.message ?? String(e));
}

export function toGeminiContents(req: Pick<ChatRequest, "messages">): Content[] {
  return req.messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: m.parts.map((p): Part => (p.type === "text" ? { text: p.text } : { inlineData: { mimeType: p.mime, data: p.data } })),
  }));
}

const BLOCKED = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY", "RECITATION"]);

export const googleProvider: ChatProvider = {
  async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
    const ai = client(req.provider);
    const config: GenerateContentConfig = {
      systemInstruction: req.system,
      maxOutputTokens: req.maxTokens,
      abortSignal: req.signal,
      ...(req.model.supportsReasoning ? { thinkingConfig: { includeThoughts: req.reasoning } } : {}),
      ...(req.nativeSearch ? { tools: [{ googleSearch: {} }] } : {}),
    };

    let stream: AsyncGenerator<import("@google/genai").GenerateContentResponse>;
    try {
      stream = await ai.models.generateContentStream({ model: req.model.modelId, contents: toGeminiContents(req), config });
    } catch (e) {
      mapError(e);
    }

    const seen = new Set<string>();
    let usage = { inputTokens: 0, outputTokens: 0 };
    let refused = false;
    try {
      for await (const chunk of stream) {
        if (chunk.promptFeedback?.blockReason) refused = true;
        const cand = chunk.candidates?.[0];
        for (const part of cand?.content?.parts ?? []) {
          if (!part.text) continue;
          yield part.thought ? { type: "reasoning", text: part.text } : { type: "text", text: part.text };
        }
        if (cand?.finishReason && BLOCKED.has(String(cand.finishReason))) refused = true;
        const sources: Source[] = [];
        for (const g of cand?.groundingMetadata?.groundingChunks ?? []) {
          const uri = g.web?.uri;
          if (uri && !seen.has(uri)) {
            seen.add(uri);
            sources.push({ title: g.web?.title || uri, url: uri });
          }
        }
        if (sources.length) yield { type: "sources", sources };
        const u = chunk.usageMetadata;
        if (u) {
          usage = {
            inputTokens: u.promptTokenCount ?? 0,
            outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
          };
        }
      }
    } catch (e) {
      mapError(e);
    }
    if (refused) yield { type: "refusal" };
    yield { type: "usage", ...usage };
  },

  async listModels(p: ProviderConfig) {
    const ai = client(p);
    const out: { id: string; name: string }[] = [];
    try {
      const pager = await ai.models.list({ config: { pageSize: 100, abortSignal: AbortSignal.timeout(20_000) } });
      for await (const m of pager) {
        const actions = m.supportedActions ?? [];
        if (m.name && actions.includes("generateContent") && !/-tts\b/.test(m.name)) out.push({ id: m.name.replace(/^models\//, ""), name: m.displayName || m.name });
        if (out.length >= 500) break;
      }
    } catch (e) {
      mapError(e);
    }
    return out;
  },
};

/**
 * Image generation through the Gemini API.
 *  - "imagen-*" models use the Imagen endpoint (models.generateImages).
 *  - Gemini image models (e.g. "gemini-2.5-flash-image") return the picture as inline
 *    data from generateContent with the IMAGE response modality.
 * Nothing is faked: if the API returns no image, the reason (safety block, text-only
 * answer) is reported as an error.
 */
export async function googleGenerateImage(p: ProviderConfig, model: string, prompt: string, signal: AbortSignal) {
  const ai = client(p);
  try {
    if (/^(models\/)?imagen-/.test(model)) {
      const r = await ai.models.generateImages({
        model,
        prompt,
        config: { numberOfImages: 1, abortSignal: signal },
      });
      const img = r.generatedImages?.[0];
      if (!img?.image?.imageBytes) {
        throw new ProviderError("image_blocked", img?.raiFilteredReason ?? "no image returned");
      }
      return { bytes: Buffer.from(img.image.imageBytes, "base64"), revisedPrompt: img.enhancedPrompt, inputTokens: 0, outputTokens: 0 };
    }
    const r = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: { responseModalities: ["IMAGE", "TEXT"], abortSignal: signal },
    });
    const parts = r.candidates?.[0]?.content?.parts ?? [];
    const image = parts.find((part) => part.inlineData?.data && (part.inlineData.mimeType ?? "").startsWith("image/"));
    const caption = parts.map((part) => part.text ?? "").join("").trim();
    if (!image?.inlineData?.data) {
      const reason = r.promptFeedback?.blockReason ?? r.candidates?.[0]?.finishReason ?? "";
      if (reason && reason !== "STOP") throw new ProviderError("image_blocked", String(reason));
      throw new ProviderError("image_no_output", caption.slice(0, 300) || "no image returned");
    }
    return {
      bytes: Buffer.from(image.inlineData.data, "base64"),
      revisedPrompt: caption || undefined,
      inputTokens: r.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: r.usageMetadata?.candidatesTokenCount ?? 0,
    };
  } catch (e) {
    mapError(e);
  }
}

/** Speech-to-text with a Gemini model's audio input. Returns the plain transcript. */
export async function googleTranscribe(p: ProviderConfig, model: string, audio: Buffer, mime: string, lang: string, signal: AbortSignal) {
  const ai = client(p);
  try {
    const r = await ai.models.generateContent({
      model,
      contents: [{
        role: "user",
        parts: [
          { inlineData: { mimeType: mime, data: audio.toString("base64") } },
          { text: `Transcribe the speech in this recording verbatim, in the language it is spoken (most likely ${lang}). Reply with the transcript only, without quotes, labels or commentary. If nothing is said, reply with nothing.` },
        ],
      }],
      config: { abortSignal: signal, temperature: 0 },
    });
    return {
      text: (r.text ?? "").trim(),
      inputTokens: r.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: r.usageMetadata?.candidatesTokenCount ?? 0,
    };
  } catch (e) {
    mapError(e);
  }
}
