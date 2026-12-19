/**
 * Wire-format tests for each provider adapter, run against local HTTP servers
 * that speak the provider's streaming protocol. They verify the request we send
 * (auth header, model, parameters) and that streamed events are parsed into
 * text / reasoning / sources / usage / refusal correctly. They do NOT prove a
 * live account works — use Admin → Providers → "Test connection" for that.
 */
import { afterEach, describe, expect, it } from "vitest";
import { anthropicProvider } from "@/lib/server/ai/anthropic";
import { googleProvider } from "@/lib/server/ai/google";
import { openaiProvider } from "@/lib/server/ai/openai";
import { sseData } from "@/lib/server/ai/sse";
import { ProviderError, type ChatRequest, type ModelConfig, type ProviderType, type StreamEvent } from "@/lib/server/ai/types";
import { serve, sse } from "../helpers/http";

let closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.map((c) => c()));
  closers = [];
});

async function server(handler: Parameters<typeof serve>[0]) {
  const s = await serve(handler);
  closers.push(s.close);
  return s;
}

function req(type: ProviderType, baseUrl: string, over: Partial<ChatRequest> = {}, model: Partial<ModelConfig> = {}): ChatRequest {
  return {
    provider: { id: "p", type, name: type, baseUrl, apiKey: "k-test" },
    model: {
      id: "m", providerId: "p", modelId: "model-x", displayName: "X", kind: "chat", supportsVision: true, supportsReasoning: false,
      supportsNativeSearch: false, supportsDocuments: true, contextWindow: 100_000, maxOutputTokens: 4096, inputPricePerMtok: 0,
      outputPricePerMtok: 0, options: {}, ...model,
    },
    system: "SYS",
    messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }],
    reasoning: false,
    nativeSearch: false,
    maxTokens: 1000,
    signal: new AbortController().signal,
    userId: "u1",
    ...over,
  };
}

async function collect(gen: AsyncGenerator<StreamEvent>) {
  const out: StreamEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}
const textOf = (ev: StreamEvent[]) => ev.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("");

describe("SSE parser", () => {
  it("handles chunk boundaries, CRLF and multi-line data", async () => {
    const enc = new TextEncoder();
    const parts = ["data: {\"a\"", ":1}\r\n\r\ndata: line1\ndata: line2\n\n: comment\n", "event: x\ndata: last"];
    const body = new ReadableStream<Uint8Array>({ start(c) { parts.forEach((p) => c.enqueue(enc.encode(p))); c.close(); } });
    const got: string[] = [];
    for await (const d of sseData(body)) got.push(d);
    expect(got).toEqual(['{"a":1}', "line1\nline2", "last"]);
  });
});

describe("OpenAI / OpenAI-compatible adapter", () => {
  it("streams text and usage, sends bearer auth and system message", async () => {
    const s = await server((c, res) =>
      sse(res, [
        { data: { choices: [{ delta: { reasoning_content: "thinking" } }] } },
        { data: { choices: [{ delta: { content: "Hel" } }] } },
        { data: { choices: [{ delta: { content: "lo" }, finish_reason: "stop" }] } },
        { data: { choices: [], usage: { prompt_tokens: 11, completion_tokens: 2 } } },
        "[DONE]",
      ]),
    );
    const ev = await collect(openaiProvider.stream(req("openai_compatible", s.url)));
    expect(textOf(ev)).toBe("Hello");
    expect(ev).toContainEqual({ type: "reasoning", text: "thinking" });
    expect(ev.at(-1)).toEqual({ type: "usage", inputTokens: 11, outputTokens: 2 });
    const call = s.calls[0];
    expect(call.url).toBe("/chat/completions");
    expect(call.headers.authorization).toBe("Bearer k-test");
    const body = call.body as { model: string; messages: { role: string; content: string }[]; max_tokens: number };
    expect(body.model).toBe("model-x");
    expect(body.messages[0]).toEqual({ role: "system", content: "SYS" });
    expect(body.max_tokens).toBe(1000);
  });
  it("uses developer role and max_completion_tokens for OpenAI itself", async () => {
    const s = await server((c, res) => sse(res, ["[DONE]"]));
    await collect(openaiProvider.stream(req("openai", s.url)));
    const body = s.calls[0].body as Record<string, unknown> & { messages: { role: string }[] };
    expect(body.messages[0].role).toBe("developer");
    expect(body.max_completion_tokens).toBe(1000);
  });
  it("maps HTTP errors to provider error codes", async () => {
    const s = await server((c, res) => { res.writeHead(401, { "content-type": "application/json" }); res.end('{"error":{"message":"bad key"}}'); });
    await expect(collect(openaiProvider.stream(req("openai_compatible", s.url)))).rejects.toMatchObject({ code: "provider_auth" });
    const s2 = await server((c, res) => { res.writeHead(429); res.end("slow down"); });
    await expect(collect(openaiProvider.stream(req("openai_compatible", s2.url)))).rejects.toMatchObject({ code: "provider_rate_limited" });
  });
  it("refuses to run without a key", async () => {
    const r = req("openai", "http://127.0.0.1:1");
    r.provider.apiKey = null;
    await expect(collect(openaiProvider.stream(r))).rejects.toBeInstanceOf(ProviderError);
  });
  it("reports unreachable servers", async () => {
    await expect(collect(openaiProvider.stream(req("openai_compatible", "http://127.0.0.1:1")))).rejects.toMatchObject({ code: "provider_unreachable" });
  });
  it("flags content-filter refusals", async () => {
    const s = await server((c, res) => sse(res, [{ data: { choices: [{ delta: {}, finish_reason: "content_filter" }] } }, "[DONE]"]));
    expect(await collect(openaiProvider.stream(req("openai_compatible", s.url)))).toContainEqual({ type: "refusal" });
  });
});

describe("Google Gemini adapter", () => {
  it("streams text, thoughts, grounding sources and usage", async () => {
    const s = await server((c, res) =>
      sse(res, [
        { data: { candidates: [{ content: { parts: [{ text: "plan", thought: true }] } }] } },
        { data: { candidates: [{ content: { parts: [{ text: "Bonjour" }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://a.example", title: "A" } }] } }] } },
        { data: { candidates: [{ content: { parts: [{ text: " !" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, thoughtsTokenCount: 2 } } },
      ]),
    );
    const ev = await collect(googleProvider.stream(req("google", s.url, { nativeSearch: true, reasoning: true }, { supportsReasoning: true })));
    expect(textOf(ev)).toBe("Bonjour !");
    expect(ev).toContainEqual({ type: "reasoning", text: "plan" });
    expect(ev).toContainEqual({ type: "sources", sources: [{ title: "A", url: "https://a.example" }] });
    expect(ev.at(-1)).toEqual({ type: "usage", inputTokens: 5, outputTokens: 5 });
    const call = s.calls[0];
    expect(call.url).toBe("/models/model-x:streamGenerateContent?alt=sse");
    expect(call.headers["x-goog-api-key"]).toBe("k-test");
    const body = call.body as { tools: unknown[]; systemInstruction: unknown; generationConfig: { thinkingConfig: unknown } };
    expect(body.tools).toEqual([{ google_search: {} }]);
    expect(body.systemInstruction).toEqual({ parts: [{ text: "SYS" }] });
    expect(body.generationConfig.thinkingConfig).toEqual({ includeThoughts: true });
  });
  it("flags safety blocks as refusals", async () => {
    const s = await server((c, res) => sse(res, [{ data: { candidates: [{ finishReason: "SAFETY" }] } }]));
    expect(await collect(googleProvider.stream(req("google", s.url)))).toContainEqual({ type: "refusal" });
  });
});

describe("Anthropic adapter (official SDK)", () => {
  const msgStart = { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 20, output_tokens: 1, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 } } };
  const events = (stopReason: string) => [
    { event: "message_start", data: msgStart },
    { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } } },
    { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Let me think." } } },
    { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } } },
    { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
    { event: "content_block_start", data: { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } } },
    { event: "content_block_delta", data: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hello " } } },
    { event: "content_block_delta", data: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "there" } } },
    { event: "content_block_stop", data: { type: "content_block_stop", index: 1 } },
    { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 7 } } },
    { event: "message_stop", data: { type: "message_stop" } },
  ];

  it("streams thinking and text, sends adaptive thinking, effort, fallbacks and caching", async () => {
    const s = await server((c, res) => sse(res, events("end_turn")));
    const ev = await collect(
      anthropicProvider.stream(req("anthropic", s.url, { reasoning: true, nativeSearch: true }, { modelId: "claude-opus-5-5", supportsReasoning: true, options: { server_fallback: true } })),
    );
    expect(textOf(ev)).toBe("Hello there");
    expect(ev).toContainEqual({ type: "reasoning", text: "Let me think." });
    expect(ev.at(-1)).toEqual({ type: "usage", inputTokens: 25, outputTokens: 7 });
    const call = s.calls[0];
    expect(call.url).toMatch(/^\/v1\/messages/);
    expect(call.headers.authorization).toBe("Bearer k-test");
    expect(String(call.headers["anthropic-beta"])).toContain("server-side-fallback-2026-07-01");
    const body = call.body as Record<string, unknown>;
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(body.output_config).toEqual({ effort: "high" });
    expect(body.fallbacks).toBe("default");
    expect(body.tools).toEqual([{ type: "web_search_20260318", name: "web_search", max_uses: 5 }]);
    expect(body.system).toEqual([{ type: "text", text: "SYS", cache_control: { type: "ephemeral" } }]);
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("betas");
  });
  it("reports refusals", async () => {
    const s = await server((c, res) => sse(res, events("refusal")));
    expect(await collect(anthropicProvider.stream(req("anthropic", s.url)))).toContainEqual({ type: "refusal" });
  });
  it("maps authentication errors", async () => {
    const s = await server((c, res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
    });
    await expect(collect(anthropicProvider.stream(req("anthropic", s.url)))).rejects.toMatchObject({ code: "provider_auth" });
  });
});
