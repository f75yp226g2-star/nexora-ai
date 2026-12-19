import "server-only";
import { env } from "../env";
import type { Source } from "./types";

export type SearchBackend = "tavily" | "brave";

export function configuredSearchBackends(): SearchBackend[] {
  const e = env();
  const out: SearchBackend[] = [];
  if (e.TAVILY_API_KEY) out.push("tavily");
  if (e.BRAVE_SEARCH_API_KEY) out.push("brave");
  return out;
}

export class SearchError extends Error {}

/** Runs a web search with an external API. Results are untrusted third-party content. */
export async function webSearch(backend: SearchBackend, query: string, maxResults: number, signal: AbortSignal): Promise<Source[]> {
  const q = query.slice(0, 400);
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  if (backend === "tavily") {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env().TAVILY_API_KEY}` },
      body: JSON.stringify({ query: q, max_results: maxResults, search_depth: "basic" }),
      signal: timeout,
    });
    if (!res.ok) throw new SearchError(`tavily ${res.status}`);
    const json = (await res.json()) as { results?: { title?: string; url?: string; content?: string }[] };
    return (json.results ?? [])
      .filter((r) => r.url?.startsWith("http"))
      .map((r) => ({ title: (r.title || r.url!).slice(0, 300), url: r.url!, snippet: (r.content ?? "").slice(0, 1500) }));
  }
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${maxResults}`;
  const res = await fetch(url, {
    headers: { accept: "application/json", "x-subscription-token": env().BRAVE_SEARCH_API_KEY! },
    signal: timeout,
  });
  if (!res.ok) throw new SearchError(`brave ${res.status}`);
  const json = (await res.json()) as { web?: { results?: { title?: string; url?: string; description?: string }[] } };
  return (json.web?.results ?? [])
    .filter((r) => r.url?.startsWith("http"))
    .map((r) => ({ title: (r.title || r.url!).slice(0, 300), url: r.url!, snippet: stripTags(r.description ?? "").slice(0, 1500) }));
}

function stripTags(s: string) {
  return s.replace(/<[^>]*>/g, "");
}
