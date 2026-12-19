import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { ChatProvider, ChatRequest, ProviderConfig, Source, StreamEvent } from "./types";
import { ProviderError, providerErrorFromStatus } from "./types";

function client(p: ProviderConfig) {
  if (!p.apiKey) throw new ProviderError("provider_not_configured");
  // Explicit base URL so an ambient ANTHROPIC_BASE_URL on the server never redirects traffic.
  return new Anthropic({ apiKey: p.apiKey, baseURL: p.baseUrl || "https://api.anthropic.com", maxRetries: 2 });
}

function mapError(e: unknown): unknown {
  if (e instanceof Anthropic.APIUserAbortError) return e;
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError("provider_unreachable", e.message);
  if (e instanceof Anthropic.APIError) return providerErrorFromStatus(e.status ?? 500, e.message);
  return e;
}

type ImageMime = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

function toAnthropicMessages(req: ChatRequest): Anthropic.Beta.BetaMessageParam[] {
  return req.messages.map((m) => ({
    role: m.role,
    content: m.parts.map((p) =>
      p.type === "text"
        ? ({ type: "text", text: p.text } as const)
        : ({ type: "image", source: { type: "base64", media_type: p.mime as ImageMime, data: p.data } } as const),
    ),
  }));
}

export const anthropicProvider: ChatProvider = {
  async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
    const c = client(req.provider);
    const messages = toAnthropicMessages(req);
    const useFallbacks = req.model.options.server_fallback === true;
    const seen = new Set<string>();
    let inputTokens = 0;
    let outputTokens = 0;

    // pause_turn means a server tool (web search) paused a long turn; resume by resending.
    for (let round = 0; round < 4; round++) {
      const params: Anthropic.Beta.MessageCreateParamsStreaming = {
        model: req.model.modelId,
        max_tokens: req.maxTokens,
        // Stable system prompt is cached across turns (prefix caching).
        system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
        messages,
        stream: true,
        metadata: { user_id: req.userId },
      };
      if (req.model.supportsReasoning) {
        params.thinking = req.reasoning ? { type: "adaptive", display: "summarized" } : { type: "adaptive" };
        params.output_config = { effort: req.reasoning ? "high" : "low" };
      }
      if (req.nativeSearch) {
        params.tools = [{ type: "web_search_20260318", name: "web_search", max_uses: 5 }];
      }
      if (useFallbacks) {
        params.betas = ["server-side-fallback-2026-07-01"];
        params.fallbacks = "default";
      }

      let final: Anthropic.Beta.BetaMessage;
      try {
        const stream = c.beta.messages.stream(params, { signal: req.signal });
        for await (const event of stream) {
          if (event.type === "content_block_start" && event.content_block.type === "web_search_tool_result") {
            const content = event.content_block.content;
            if (Array.isArray(content)) {
              const sources: Source[] = [];
              for (const r of content) {
                if (r.type === "web_search_result" && !seen.has(r.url)) {
                  seen.add(r.url);
                  sources.push({ title: r.title, url: r.url });
                }
              }
              if (sources.length) yield { type: "sources", sources };
            }
          } else if (event.type === "content_block_delta") {
            const d = event.delta;
            if (d.type === "text_delta") yield { type: "text", text: d.text };
            else if (d.type === "thinking_delta" && d.thinking) yield { type: "reasoning", text: d.thinking };
            else if (d.type === "citations_delta" && d.citation.type === "web_search_result_location") {
              if (!seen.has(d.citation.url)) {
                seen.add(d.citation.url);
                yield { type: "sources", sources: [{ title: d.citation.title ?? d.citation.url, url: d.citation.url }] };
              }
            }
          }
        }
        final = await stream.finalMessage();
      } catch (e) {
        throw mapError(e);
      }

      inputTokens += final.usage.input_tokens + (final.usage.cache_read_input_tokens ?? 0) + (final.usage.cache_creation_input_tokens ?? 0);
      outputTokens += final.usage.output_tokens;

      if (final.stop_reason === "refusal") {
        yield { type: "refusal" };
        break;
      }
      if (final.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: final.content as Anthropic.Beta.BetaContentBlockParam[] });
        continue;
      }
      break;
    }
    yield { type: "usage", inputTokens, outputTokens };
  },

  async listModels(p: ProviderConfig) {
    try {
      const out: { id: string; name: string }[] = [];
      for await (const m of client(p).models.list({ limit: 100 })) out.push({ id: m.id, name: m.display_name });
      return out;
    } catch (e) {
      throw mapError(e);
    }
  },
};
