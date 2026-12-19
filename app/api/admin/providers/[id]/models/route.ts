import { z } from "zod";
import { body, ok, route, uuid } from "@/lib/server/api";
import { asSystem, asUser, one } from "@/lib/server/db";
import { AppError, notFound } from "@/lib/server/errors";
import { audit, captureError } from "@/lib/server/log";
import { modelInput } from "@/lib/server/admin-providers";
import { providerImpl, toModelConfig, toProviderConfig, type ModelRow, type ProviderRow } from "@/lib/server/ai/registry";
import { ProviderError } from "@/lib/server/ai/types";

type P = { id: string };

async function loadProvider(id: string) {
  const p = await asSystem((tx) => one<ProviderRow>(tx, "SELECT * FROM providers WHERE id = $1", [id]));
  if (!p) throw notFound();
  return p;
}

type ChatCheck = { ok: boolean; model: string; error?: string; detail?: string };

/** Sends one tiny real chat request to the provider's default (or first) enabled chat model. */
async function chatCheck(p: ProviderRow): Promise<ChatCheck | null> {
  const m = await asSystem((tx) =>
    one<ModelRow>(tx, "SELECT * FROM models WHERE provider_id = $1 AND kind = 'chat' AND enabled ORDER BY is_default DESC, sort_order LIMIT 1", [p.id]),
  );
  if (!m) return null;
  try {
    const stream = providerImpl(p.type).stream({
      provider: toProviderConfig(p), model: toModelConfig(m), system: "Reply with the single word: OK",
      messages: [{ role: "user", parts: [{ type: "text", text: "Connection test. Reply with OK." }] }],
      reasoning: false, nativeSearch: false, maxTokens: 256, signal: AbortSignal.timeout(30_000), userId: "admin-test",
    });
    for await (const ev of stream) void ev;
    return { ok: true, model: m.display_name };
  } catch (e) {
    if (e instanceof ProviderError) return { ok: false, model: m.display_name, error: e.code, detail: e.detail.slice(0, 300) };
    return { ok: false, model: m.display_name, error: "provider_unreachable", detail: (e as Error).message?.slice(0, 300) };
  }
}

/**
 * GET: live connection test — lists the models the provider actually serves with the configured key,
 * then (unless ?chat=0) sends one tiny chat request to its default enabled model.
 * These are real API calls; nothing is assumed to be connected.
 */
export const GET = route<P>({ auth: "admin" }, async ({ req, params }) => {
  const p = await loadProvider(uuid.parse(params.id));
  try {
    const models = await providerImpl(p.type).listModels(toProviderConfig(p));
    const chat = new URL(req.url).searchParams.get("chat") === "0" ? null : await chatCheck(p);
    return ok({ ok: true, models, chat });
  } catch (e) {
    if (e instanceof ProviderError) return ok({ ok: false, error: e.code, detail: e.detail.slice(0, 300) });
    await captureError("admin.provider_test", e);
    return ok({ ok: false, error: "provider_unreachable" });
  }
});

const createSchema = z.union([
  z.object({ import: z.array(z.object({ id: z.string().min(1).max(200), name: z.string().max(200) })).max(500) }),
  modelInput,
]);

/** POST: add one model, or import a list (from GET) as disabled models for the admin to review. */
export const POST = route<P>({ auth: "admin" }, async ({ req, session, params, ip }) => {
  const providerId = uuid.parse(params.id);
  await loadProvider(providerId);
  const input = await body(req, createSchema);
  if ("import" in input) {
    const imported = await asUser(session.user, async (tx) => {
      let n = 0;
      for (const m of input.import) {
        const r = await tx.query(
          `INSERT INTO models (provider_id, model_id, display_name, enabled) VALUES ($1, $2, $3, false)
           ON CONFLICT (provider_id, model_id, kind) DO NOTHING`,
          [providerId, m.id, (m.name || m.id).slice(0, 120)],
        );
        n += r.rowCount ?? 0;
      }
      await audit(tx, { actorId: session.user.id, action: "admin.models_imported", targetType: "provider", targetId: providerId, metadata: { count: n }, ip });
      return n;
    });
    return ok({ imported });
  }
  const m = input;
  const row = await asUser(session.user, async (tx) => {
    const dup = await one(tx, "SELECT 1 FROM models WHERE provider_id = $1 AND model_id = $2 AND kind = $3", [providerId, m.modelId, m.kind]);
    if (dup) throw new AppError("validation", 409);
    const r = await one(
      tx,
      `INSERT INTO models (provider_id, model_id, display_name, kind, enabled, supports_vision, supports_reasoning, supports_native_search,
                           context_window, max_output_tokens, input_price_per_mtok, output_price_per_mtok, options)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [providerId, m.modelId, m.displayName, m.kind, m.enabled, m.supportsVision, m.supportsReasoning, m.supportsNativeSearch,
        m.contextWindow, m.maxOutputTokens, m.inputPricePerMtok, m.outputPricePerMtok, JSON.stringify({ server_fallback: m.serverFallback })],
    );
    await audit(tx, { actorId: session.user.id, action: "admin.model_created", targetType: "model", targetId: (r as { id: string }).id, metadata: { modelId: m.modelId }, ip });
    return r;
  });
  return ok({ model: row });
});
