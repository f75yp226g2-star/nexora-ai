/**
 * Seeds the provider catalogue. Idempotent: existing providers/models are left
 * untouched. No API keys are written here — keys come from server-side env vars
 * (ANTHROPIC_API_KEY, OPENAI_API_KEY, GOOGLE_API_KEY) or are entered in
 * Admin → Providers, where they are encrypted at rest.
 *
 * Only Claude models are pre-registered, because their IDs and prices are known.
 * OpenAI and Google models are imported from the provider's live model list
 * (Admin → Providers → "Import models") once a key is configured, so the
 * catalogue never lists a model the account cannot actually call.
 */
import { asSystem, one, pool } from "@/lib/server/db";

const PROVIDERS = [
  { type: "anthropic", name: "Anthropic" },
  { type: "openai", name: "OpenAI" },
  { type: "google", name: "Google Gemini" },
] as const;

const CLAUDE_MODELS = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", inP: 4, outP: 20, def: true, order: 10, maxOut: 32000 },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", inP: 2, outP: 10, def: false, order: 20, maxOut: 32000 },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", inP: 0.1, outP: 0.5, def: false, order: 30, maxOut: 16000 },
];

async function main() {
  await asSystem(async (tx) => {
    const ids: Record<string, string> = {};
    for (const p of PROVIDERS) {
      const existing = await one<{ id: string }>(tx, "SELECT id FROM providers WHERE type = $1 ORDER BY created_at LIMIT 1", [p.type]);
      if (existing) {
        ids[p.type] = existing.id;
        console.log(`provider ${p.name}: exists`);
        continue;
      }
      const row = await one<{ id: string }>(tx, "INSERT INTO providers (type, name) VALUES ($1, $2) RETURNING id", [p.type, p.name]);
      ids[p.type] = row!.id;
      console.log(`provider ${p.name}: created`);
    }
    const hasDefault = await one(tx, "SELECT 1 FROM models WHERE is_default AND kind = 'chat'");
    for (const m of CLAUDE_MODELS) {
      const r = await tx.query(
        `INSERT INTO models (provider_id, model_id, display_name, kind, enabled, is_default, supports_vision,
           supports_reasoning, supports_native_search, supports_documents, context_window, max_output_tokens,
           input_price_per_mtok, output_price_per_mtok, options, sort_order)
         VALUES ($1, $2, $3, 'chat', true, $4, true, true, true, true, 1000000, $5, $6, $7, $8, $9)
         ON CONFLICT (provider_id, model_id, kind) DO NOTHING`,
        [ids.anthropic, m.id, m.name, m.def && !hasDefault, m.maxOut, m.inP, m.outP,
         JSON.stringify({ server_fallback: m.id !== "claude-haiku-5-5" }), m.order],
      );
      console.log(`model ${m.id}: ${r.rowCount ? "created" : "exists"}`);
    }
  });
  console.log("seed complete. Configure API keys via env vars or Admin → Providers.");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
