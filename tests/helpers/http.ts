import http from "node:http";

export type Captured = { method: string; url: string; headers: http.IncomingHttpHeaders; body: unknown };

/** Starts a throwaway local HTTP server; the handler gets the parsed JSON body. */
export async function serve(handler: (req: Captured, res: http.ServerResponse) => void) {
  const calls: Captured[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body: unknown = raw;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        /* keep raw */
      }
      const c = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body };
      calls.push(c);
      handler(c, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}

export function sse(res: http.ServerResponse, events: (string | { event?: string; data: unknown })[]) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const e of events) {
    if (typeof e === "string") res.write(`data: ${e}\n\n`);
    else res.write(`${e.event ? `event: ${e.event}\n` : ""}data: ${JSON.stringify(e.data)}\n\n`);
  }
  res.end();
}
