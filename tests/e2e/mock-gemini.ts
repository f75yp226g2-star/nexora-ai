/**
 * Test double for the Gemini Developer API, speaking the same wire protocol the official
 * @google/genai SDK uses (v1 REST + SSE). Used ONLY by automated tests to exercise the real
 * Gemini code path through the chat UI without spending a real key's quota. It is never
 * wired into the application itself.
 *
 * Replies "Gemini: <last line of the last user message> (turns: N)", where N is the number of
 * messages the request carried, so tests can prove conversation history is sent.
 * A message containing "QUOTA-TEST" gets the 429 RESOURCE_EXHAUSTED body Google returns when
 * the free tier's daily limit is used up.
 */
import http from "node:http";

export interface GeminiMock {
  url: string;
  requests: { path: string; body: any; key: string | undefined }[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Make speech requests fail with the free tier's quota error. */
  ttsQuota: boolean;
  /** Make speech requests answer with text and no audio (seen on the real API now and then). */
  ttsNoAudio: boolean;
  close(): Promise<void>;
}

/** A real 1×1 PNG, so the server's content sniffing accepts it. */
export const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

export function startMockGemini(port = 0, apiKey = "gemini-test-key"): Promise<GeminiMock> {
  const requests: GeminiMock["requests"] = [];
  const mock = { ttsQuota: false, ttsNoAudio: false };
  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      const key = req.headers["x-goog-api-key"] as string | undefined;
      requests.push({ path: req.url ?? "", body, key });
      if (key !== apiKey) {
        json(res, 400, { error: { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key.",
          details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }] } });
        return;
      }
      if (req.method === "GET" && /^\/v1(beta)?\/models(\?|$)/.test(req.url ?? "")) {
        json(res, 200, { models: [
          { name: "models/gemini-3.5-flash-lite", displayName: "Gemini E2E Flash", supportedGenerationMethods: ["generateContent", "countTokens"] },
          { name: "models/text-embedding-004", displayName: "Embedding", supportedGenerationMethods: ["embedContent"] },
          { name: "models/gemini-2.5-flash-preview-tts", displayName: "Gemini Flash TTS", supportedGenerationMethods: ["generateContent", "countTokens"] },
          { name: "models/gemini-2.5-pro-preview-tts", displayName: "Gemini Pro TTS (paid)", supportedGenerationMethods: ["generateContent", "countTokens"] },
        ] });
        return;
      }
      const m = req.url?.match(/^\/v1\/models\/([^:]+):streamGenerateContent\?alt=sse$/);
      if (req.method === "POST" && m) {
        const contents = (body?.contents ?? []) as { role: string; parts: { text?: string }[] }[];
        const lastUser = [...contents].reverse().find((c) => c.role === "user");
        const text = (lastUser?.parts ?? []).map((p) => p.text ?? "").join("\n").trim().split("\n").pop() ?? "";
        if (text.includes("QUOTA-TEST")) {
          json(res, 429, { error: { code: 429, status: "RESOURCE_EXHAUSTED",
            message: "You exceeded your current quota, please check your plan and billing details.",
            details: [
              { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{
                quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] },
              { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "42s" },
            ] } });
          return;
        }
        const reply = `Gemini: ${text} (turns: ${contents.length})`;
        const half = Math.ceil(reply.length / 2);
        res.writeHead(200, { "content-type": "text/event-stream" });
        const chunk = (d: unknown) => res.write(`data: ${JSON.stringify(d)}\r\n\r\n`);
        chunk({ candidates: [{ content: { role: "model", parts: [{ text: reply.slice(0, half) }] } }], modelVersion: m[1] });
        chunk({ candidates: [{ content: { role: "model", parts: [{ text: reply.slice(half) }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 12, totalTokenCount: 52 }, modelVersion: m[1] });
        res.end();
        return;
      }
      // Speech models: AUDIO modality → 24 kHz 16-bit PCM (a 1.2 s tone), like the real API.
      const s = req.url?.match(/^\/v1(?:beta)?\/models\/([^:]+):generateContent/);
      if (req.method === "POST" && s && s[1].includes("tts")) {
        if (mock.ttsQuota) {
          json(res, 429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for metric: generate_content_free_tier_requests" } });
          return;
        }
        if (mock.ttsNoAudio) {
          json(res, 200, { candidates: [{ content: { role: "model", parts: [{ text: "I can only reply in text." }] }, finishReason: "OTHER" }] });
          return;
        }
        const cfg = body?.generationConfig ?? {};
        if (!(cfg.responseModalities ?? []).includes("AUDIO") || !cfg.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName) {
          json(res, 400, { error: { code: 400, status: "INVALID_ARGUMENT", message: "TTS needs responseModalities AUDIO and a voice" } });
          return;
        }
        const n = 24000 * 1.2;
        const pcm = Buffer.alloc(n * 2);
        for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 300 * i) / 24000) * 9000), i * 2);
        // Real speech takes a moment to make: answer after 300 ms.
        setTimeout(() => json(res, 200, { candidates: [{ content: { role: "model", parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: pcm.toString("base64") } }] }, finishReason: "STOP" }] }), 300);
        return;
      }
      // Image models: non-streaming generateContent returning the picture as inline data.
      const g = req.url?.match(/^\/v1(?:beta)?\/models\/([^:]+):generateContent/);
      if (req.method === "POST" && g && g[1].includes("image")) {
        const prompt = ((body?.contents ?? [])[0]?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
        if (!(body?.generationConfig?.responseModalities ?? []).includes("IMAGE")) {
          json(res, 400, { error: { code: 400, status: "INVALID_ARGUMENT", message: "image models need responseModalities IMAGE" } });
          return;
        }
        if (prompt.includes("BLOCK-TEST")) {
          json(res, 200, { promptFeedback: { blockReason: "SAFETY" }, candidates: [] });
          return;
        }
        json(res, 200, {
          candidates: [{ content: { role: "model", parts: [{ text: `Here is: ${prompt}` }, { inlineData: { mimeType: "image/png", data: TINY_PNG } }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 1290, totalTokenCount: 1299 },
        });
        return;
      }
      json(res, 404, { error: { code: 404, status: "NOT_FOUND", message: `no route ${req.method} ${req.url}` } });
    });
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve(Object.assign(mock, { url: `http://127.0.0.1:${addr.port}`, requests, close: () => new Promise<void>((r) => server.close(() => r())) }));
    }),
  );
}
