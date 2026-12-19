/**
 * Seeds the provider catalogue. Idempotent: existing providers/models are left
 * untouched. No API keys are written here — keys come from server-side env vars
 * (GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY) or are entered in
 * Admin → Providers, where they are encrypted at rest.
 *
 * Google Gemini is the default provider. Its pre-registered models are Flash models
 * that Google offers on the Gemini API free tier; they are priced at $0 here because a
 * free-tier key is not billed (set real prices in Admin → Providers if you enable billing).
 * Claude models are pre-registered too; OpenAI models are imported from the live list.
 * Nothing here ever switches a conversation to another model automatically.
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

// Model ids are stored without the API's "models/" prefix (the SDK adds it): this is
// models/gemini-3.5-flash-lite in Google's model list.
const GEMINI_MODELS = [
  { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", def: true, order: 1, maxOut: 8192 },
  { id: "gemini-2.5-flash-lite", name: "Gemini 2.5 Flash-Lite", def: false, order: 2, maxOut: 8192 },
];

/**
 * Gemini image model, seeded switched OFF: image output is billed (no free tier), and
 * paid models are never turned on automatically. An admin enables it under
 * Admin → AI providers → Google Gemini → Models when billing is set up.
 */
const GEMINI_IMAGE_MODEL = { id: "gemini-2.5-flash-image", name: "Gemini 2.5 Flash Image" };

/** Marker so Gemini is made the default once; later admin choices are respected. */
const GEMINI_DEFAULT_MARK = "seed.gemini_default_applied";
/** Earlier installs were seeded with gemini-2.5-flash as default; it is replaced once by the model above. */
const REPLACED_GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_REPLACE_MARK = "seed.gemini_3_5_flash_lite_applied";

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

    for (const m of GEMINI_MODELS) {
      const r = await tx.query(
        `INSERT INTO models (provider_id, model_id, display_name, kind, enabled, is_default, supports_vision,
           supports_reasoning, supports_native_search, supports_documents, context_window, max_output_tokens,
           input_price_per_mtok, output_price_per_mtok, options, sort_order)
         VALUES ($1, $2, $3, 'chat', true, false, true, true, true, true, 1000000, $4, 0, 0, '{"free_tier": true}', $5)
         ON CONFLICT (provider_id, model_id, kind) DO NOTHING`,
        [ids.google, m.id, m.name, m.maxOut, m.order],
      );
      console.log(`model ${m.id}: ${r.rowCount ? "created" : "exists"}`);
    }

    {
      const r = await tx.query(
        `INSERT INTO models (provider_id, model_id, display_name, kind, enabled, is_default, supports_vision,
           supports_reasoning, supports_native_search, supports_documents, context_window, max_output_tokens,
           input_price_per_mtok, output_price_per_mtok, options, sort_order)
         VALUES ($1, $2, $3, 'image', false, false, false, false, false, false, 32768, 8192, 0.3, 30, '{"paid": true}', 10)
         ON CONFLICT (provider_id, model_id, kind) DO NOTHING`,
        [ids.google, GEMINI_IMAGE_MODEL.id, GEMINI_IMAGE_MODEL.name],
      );
      console.log(`model ${GEMINI_IMAGE_MODEL.id} (image, disabled): ${r.rowCount ? "created" : "exists"}`);
    }

    // Make the free-tier Gemini model the default exactly once (new and existing installs).
    const marked = await one(tx, "SELECT 1 FROM platform_settings WHERE key = $1", [GEMINI_DEFAULT_MARK]);
    if (!marked) {
      const def = GEMINI_MODELS.find((m) => m.def)!;
      const target = await one<{ id: string }>(
        tx, "SELECT id FROM models WHERE provider_id = $1 AND model_id = $2 AND kind = 'chat'", [ids.google, def.id]);
      if (target) {
        await tx.query("UPDATE models SET is_default = false WHERE kind = 'chat' AND is_default AND id <> $1", [target.id]);
        await tx.query("UPDATE models SET is_default = true, enabled = true WHERE id = $1", [target.id]);
        await tx.query("UPDATE providers SET enabled = true WHERE id = $1", [ids.google]);
        await tx.query("INSERT INTO platform_settings (key, value) VALUES ($1, 'true'::jsonb)", [GEMINI_DEFAULT_MARK]);
        console.log(`default chat model: ${def.id}`);
      }
    }

    // One-time upgrade of installs seeded before: if the default is still the previously seeded
    // gemini-2.5-flash, move the default to the new model and switch the old one off. If an admin
    // chose another default meanwhile, that choice is kept.
    const replaced = await one(tx, "SELECT 1 FROM platform_settings WHERE key = $1", [GEMINI_REPLACE_MARK]);
    if (!replaced) {
      const def = GEMINI_MODELS.find((m) => m.def)!;
      const target = await one<{ id: string }>(
        tx, "SELECT id FROM models WHERE provider_id = $1 AND model_id = $2 AND kind = 'chat'", [ids.google, def.id]);
      const old = await one<{ id: string; is_default: boolean }>(
        tx, "SELECT id, is_default FROM models WHERE provider_id = $1 AND model_id = $2 AND kind = 'chat'", [ids.google, REPLACED_GEMINI_MODEL]);
      if (target && old?.is_default) {
        await tx.query("UPDATE models SET is_default = false, enabled = false WHERE id = $1", [old.id]);
        await tx.query("UPDATE models SET is_default = true, enabled = true WHERE id = $1", [target.id]);
        console.log(`default chat model: ${REPLACED_GEMINI_MODEL} → ${def.id} (old model disabled)`);
      }
      if (target) await tx.query("INSERT INTO platform_settings (key, value) VALUES ($1, 'true'::jsonb)", [GEMINI_REPLACE_MARK]);
    }

    // Editions: map edition 3.5 to the free-tier Gemini default once; the rest use the
    // platform default until an admin maps them (Admin → Settings → Editions).
    const editions = await one(tx, "SELECT 1 FROM platform_settings WHERE key = 'editions'");
    if (!editions) {
      const def = GEMINI_MODELS.find((m) => m.def)!;
      const target = await one<{ id: string }>(
        tx, "SELECT id FROM models WHERE provider_id = $1 AND model_id = $2 AND kind = 'chat' AND enabled", [ids.google, def.id]);
      await tx.query("INSERT INTO platform_settings (key, value) VALUES ('editions', $1)", [JSON.stringify(target ? { "3.5": target.id } : {})]);
      console.log(`editions: 3.5 → ${target ? def.id : "default model"}`);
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
