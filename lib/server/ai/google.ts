import "server-only";
import type { ChatProvider, ChatRequest, ProviderConfig, Source, StreamEvent } from "./types";
import { ProviderError, providerErrorFromStatus } from "./types";
import { readErrorDetail, sseData } from "./sse";

/** Google Gemini via the Generative Language REST API. */
function base(p: ProviderConfig) {
  return (p.baseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
}

async function gfetch(p: ProviderConfig, path: string, init: RequestInit) {
  if (!p.apiKey) throw new ProviderError("provider_not_configured");
  let res: Response;
  try {
    res = await fetch(`${base(p)}${path}`, {
      ...init,
      headers: { "content-type": "application/json", "x-goog-api-key": p.apiKey },
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ProviderError("provider_unreachable", (e as Error).message);
  }
  if (!res.ok) throw providerErrorFromStatus(res.status, await readErrorDetail(res));
  return res;
}

type Part = { text?: string; thought?: boolean };
type GChunk = {
  candidates?: {
    content?: { parts?: Part[] };
    finishReason?: string;
    groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] };
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
};

export const googleProvider: ChatProvider = {
  async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: req.messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: m.parts.map((p) => (p.type === "text" ? { text: p.text } : { inline_data: { mime_type: p.mime, data: p.data } })),
      })),
      generationConfig: {
        maxOutputTokens: req.maxTokens,
        ...(req.model.supportsReasoning ? { thinkingConfig: { includeThoughts: req.reasoning } } : {}),
      },
    };
    if (req.nativeSearch) body.tools = [{ google_search: {} }];

    const res = await gfetch(req.provider, `/models/${encodeURIComponent(req.model.modelId)}:streamGenerateContent?alt=sse`, {
      method: "POST",
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (!res.body) throw new ProviderError("provider_unavailable", "empty body");

    const seen = new Set<string>();
    let usage = { inputTokens: 0, outputTokens: 0 };
    let refused = false;
    for await (const data of sseData(res.body)) {
      let chunk: GChunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk.promptFeedback?.blockReason) refused = true;
      const cand = chunk.candidates?.[0];
      for (const part of cand?.content?.parts ?? []) {
        if (!part.text) continue;
        yield part.thought ? { type: "reasoning", text: part.text } : { type: "text", text: part.text };
      }
      if (cand?.finishReason && ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"].includes(cand.finishReason)) refused = true;
      const chunks = cand?.groundingMetadata?.groundingChunks ?? [];
      const sources: Source[] = [];
      for (const g of chunks) {
        if (g.web?.uri && !seen.has(g.web.uri)) {
          seen.add(g.web.uri);
          sources.push({ title: g.web.title || g.web.uri, url: g.web.uri });
        }
      }
      if (sources.length) yield { type: "sources", sources };
      if (chunk.usageMetadata) {
        usage = {
          inputTokens: chunk.usageMetadata.promptTokenCount ?? 0,
          outputTokens: (chunk.usageMetadata.candidatesTokenCount ?? 0) + (chunk.usageMetadata.thoughtsTokenCount ?? 0),
        };
      }
    }
    if (refused) yield { type: "refusal" };
    yield { type: "usage", ...usage };
  },

  async listModels(p: ProviderConfig) {
    const out: { id: string; name: string }[] = [];
    let pageToken = "";
    for (let i = 0; i < 10; i++) {
      const res = await gfetch(p, `/models?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`, {
        method: "GET",
        signal: AbortSignal.timeout(20_000),
      });
      const json = (await res.json()) as {
        models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[];
        nextPageToken?: string;
      };
      for (const m of json.models ?? []) {
        if (m.supportedGenerationMethods?.includes("generateContent")) {
          out.push({ id: m.name.replace(/^models\//, ""), name: m.displayName || m.name });
        }
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
    return out;
  },
};
