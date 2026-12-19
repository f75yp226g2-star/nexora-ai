/**
 * Live check of the Gemini integration with YOUR key: `npm run gemini:check`.
 *
 * Uses exactly the code path the chat uses (lib/server/ai/google.ts, official @google/genai SDK)
 * and the server-side GEMINI_API_KEY (or GOOGLE_API_KEY). It:
 *   1. lists the models your key can use and confirms the chosen model is among them;
 *   2. holds a real multi-turn conversation (streamed) and checks the model remembers context;
 *   3. asks in Arabic, Hebrew, French and Spanish and checks the reply is in that language.
 * About 6 small requests; on the free tier this costs nothing. It never tries another model.
 *
 * Optional: GEMINI_MODEL (default gemini-3.5-flash-lite), GEMINI_BASE_URL (testing only).
 */
import { googleProvider } from "../lib/server/ai/google";
import { ProviderError, type ChatMessage, type ModelConfig, type ProviderConfig } from "../lib/server/ai/types";

const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
const modelId = (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").replace(/^models\//, "");

const provider: ProviderConfig = { id: "check", type: "google", name: "Google Gemini", baseUrl: process.env.GEMINI_BASE_URL || null, apiKey };
const model: ModelConfig = {
  id: "check", providerId: "check", modelId, displayName: modelId, kind: "chat",
  supportsVision: true, supportsReasoning: true, supportsNativeSearch: true, supportsDocuments: true,
  contextWindow: 1_000_000, maxOutputTokens: 8192, inputPricePerMtok: 0, outputPricePerMtok: 0, options: {},
};

let failures = 0;
const pass = (m: string) => console.log(`  ✓ ${m}`);
const fail = (m: string) => { failures++; console.log(`  ✗ ${m}`); };

async function ask(messages: ChatMessage[]): Promise<string> {
  let text = "";
  let chunks = 0;
  for await (const ev of googleProvider.stream({
    provider, model, messages, reasoning: false, nativeSearch: false, maxTokens: 1024, userId: "check",
    system: "You are NEXORA AI. Always answer in the language of the user's latest message, in at most two short sentences.",
    signal: AbortSignal.timeout(60_000),
  })) {
    if (ev.type === "text") { text += ev.text; chunks++; }
    if (ev.type === "refusal") throw new Error("the model declined (safety filter)");
  }
  if (!text.trim()) throw new Error("empty reply");
  console.log(`      (${chunks} streamed chunk${chunks === 1 ? "" : "s"}) ${text.trim().replace(/\s+/g, " ").slice(0, 140)}`);
  return text;
}

const user = (t: string): ChatMessage => ({ role: "user", parts: [{ type: "text", text: t }] });
const bot = (t: string): ChatMessage => ({ role: "assistant", parts: [{ type: "text", text: t }] });

async function main() {
  if (!apiKey) {
    console.error("GEMINI_API_KEY is not set. Put it in .env (GEMINI_API_KEY=...) or export it, then run again.");
    process.exit(2);
  }
  console.log(`Gemini live check — model ${modelId}`);

  const models = await googleProvider.listModels(provider);
  if (models.some((m) => m.id === modelId)) pass(`key accepted; ${models.length} chat models available, including ${modelId}`);
  else fail(`key accepted, but ${modelId} is not in your model list (${models.slice(0, 8).map((m) => m.id).join(", ")}…)`);

  // Multi-turn: context must be kept across turns.
  const h: ChatMessage[] = [user("Hi! My name is Layla and my favourite colour is teal. Please remember both.")];
  h.push(bot(await ask(h)));
  h.push(user("ما اسمي وما هو لوني المفضل؟"));
  const r2 = await ask(h);
  h.push(bot(r2));
  if (/layla|ليلى|ليلا/i.test(r2)) pass("remembers the name from an earlier turn (conversation history works)"); else fail("did not recall the name from history");
  if (/[\u0600-\u06FF]/.test(r2)) pass("answered in Arabic"); else fail("Arabic question was not answered in Arabic");
  h.push(user("Et en français : quelle est ma couleur préférée ?"));
  const r3 = await ask(h);
  if (/turquoise|sarcelle|teal|bleu canard/i.test(r3)) pass("remembers the colour three turns later (in French)"); else fail("did not recall the colour");

  const langs: [string, string, RegExp][] = [
    ["Hebrew", "שלום! תוכל להסביר במשפט אחד מהי בינה מלאכותית?", /[\u0590-\u05FF]/],
    ["Spanish", "¡Hola! ¿Puedes explicar en una frase qué es la inteligencia artificial?", /\b(la|el|es|que|una)\b/i],
  ];
  for (const [name, q, re] of langs) {
    const r = await ask([user(q)]);
    if (re.test(r)) pass(`answered in ${name}`); else fail(`${name} question was not answered in ${name}`);
  }

  console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed: a real Gemini conversation works.");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  if (e instanceof ProviderError) {
    const hint: Record<string, string> = {
      provider_auth: "The key was rejected. Check GEMINI_API_KEY (copy it again from https://aistudio.google.com/apikey).",
      provider_quota_exceeded: "Your free-tier usage limit is used up. It resets automatically (daily limits reset at midnight Pacific time).",
      provider_rate_limited: "Too many requests per minute on the free tier. Wait a minute and run again.",
      provider_bad_request: `Google rejected the request — the model "${modelId}" may not be available to your key. Set GEMINI_MODEL to one from your list.`,
    };
    console.error(`\n✗ ${e.code}: ${hint[e.code] ?? ""}\n  ${e.detail}`);
  } else {
    console.error(`\n✗ ${(e as Error).message}`);
  }
  process.exit(1);
});
