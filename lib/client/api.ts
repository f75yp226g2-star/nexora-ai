"use client";

export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
    public extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export function csrfToken(): string {
  const m = document.cookie.match(/(?:^|;\s*)nexora_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

type Opts = { method?: string; json?: unknown; body?: BodyInit; signal?: AbortSignal };

/** fetch wrapper: sends the CSRF token, parses JSON, throws ApiError with a translatable code. */
export async function api<T = Record<string, unknown>>(path: string, opts: Opts = {}): Promise<T> {
  const res = await rawApi(path, opts);
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  return data as T;
}

export async function rawApi(path: string, opts: Opts = {}): Promise<Response> {
  const method = opts.method ?? (opts.json !== undefined || opts.body ? "POST" : "GET");
  const headers: Record<string, string> = {};
  if (method !== "GET") headers["x-csrf-token"] = csrfToken();
  if (opts.json !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body,
      signal: opts.signal,
      credentials: "same-origin",
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("network", 0);
  }
  if (!res.ok) {
    let data: Record<string, unknown> = {};
    try {
      data = await res.json();
    } catch {
      // non-JSON error body
    }
    const code = typeof data.error === "string" ? data.error : res.status === 413 ? "payload_too_large" : "internal";
    throw new ApiError(code, res.status, data);
  }
  return res;
}

/** Read an NDJSON response stream as parsed events. */
export async function* ndjson<T>(res: Response): AsyncGenerator<T> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) yield JSON.parse(line) as T;
    }
  }
  if (buf.trim()) yield JSON.parse(buf) as T;
}
