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
  try {
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    // A 200 that is not JSON came from something in front of the app (captive portal, proxy page).
    throw new ApiError("bad_response", res.status);
  }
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
    throw new ApiError(typeof data.error === "string" ? data.error : statusCode(res.status), res.status, data);
  }
  return res;
}

/**
 * Error code for a failed response without a JSON body: these come from the hosting edge
 * or a proxy (app down, restarting, timed out, body too big), not from the app itself.
 */
export function statusCode(status: number): string {
  if (status === 413) return "payload_too_large";
  if (status === 408 || status === 504) return "timeout";
  if (status === 502 || status === 503) return "server_unreachable";
  if (status === 429) return "server_busy";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  return "internal";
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
