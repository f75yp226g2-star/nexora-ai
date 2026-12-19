/**
 * Test double for an OpenAI-compatible server. Used ONLY by automated tests to
 * exercise the real provider code path (HTTP + SSE parsing, persistence, usage)
 * without a paid API key. It is never wired into the application itself.
 */
import http from "node:http";

export interface MockServer {
  url: string;
  requests: { path: string; body: unknown; auth: string | undefined }[];
  close(): Promise<void>;
}

export function startMockOpenAI(port = 0, apiKey = "test-key"): Promise<MockServer> {
  const requests: MockServer["requests"] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      requests.push({ path: req.url ?? "", body, auth: req.headers.authorization });
      if (req.headers.authorization !== `Bearer ${apiKey}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "invalid api key" } }));
        return;
      }
      if (req.method === "GET" && req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "mock-chat" }, { id: "mock-chat-2" }] }));
        return;
      }
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        const msgs = body.messages as { role: string; content: unknown }[];
        const last = msgs.filter((m) => m.role === "user").at(-1);
        const text = typeof last?.content === "string" ? last.content
          : (last?.content as { type: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text).join("");
        const reply = `Echo: ${text.split("\n").at(-1)}`;
        res.writeHead(200, { "content-type": "text/event-stream" });
        const chunks = reply.match(/.{1,6}/gs) ?? [];
        for (const c of chunks) res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: c } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 42, completion_tokens: chunks.length } })}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(404).end();
    });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${addr.port}/v1`, requests, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

if (process.argv[1]?.endsWith("mock-openai.ts")) {
  startMockOpenAI(Number(process.argv[2] ?? 4010)).then((s) => console.log(`mock OpenAI-compatible server on ${s.url}`));
}
