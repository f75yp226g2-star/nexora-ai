import { body, ok, route, uuid } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { notFound } from "@/lib/server/errors";
import { audit } from "@/lib/server/log";
import { modelPatch as patch } from "@/lib/server/admin-providers";

type P = { id: string };

export const PATCH = route<P>({ auth: "admin" }, async ({ req, session, params, ip }) => {
  const id = uuid.parse(params.id);
  const m = await body(req, patch);
  const row = await asUser(session.user, async (tx) => {
    if (m.isDefault) await tx.query("UPDATE models SET is_default = false WHERE is_default AND kind = 'chat' AND id <> $1", [id]);
    const r = await one(
      tx,
      `UPDATE models SET
         model_id = COALESCE($2, model_id), display_name = COALESCE($3, display_name), enabled = COALESCE($4, enabled),
         supports_vision = COALESCE($5, supports_vision), supports_reasoning = COALESCE($6, supports_reasoning),
         supports_native_search = COALESCE($7, supports_native_search), context_window = COALESCE($8, context_window),
         max_output_tokens = COALESCE($9, max_output_tokens), input_price_per_mtok = COALESCE($10, input_price_per_mtok),
         output_price_per_mtok = COALESCE($11, output_price_per_mtok), kind = COALESCE($12, kind),
         is_default = COALESCE($13, is_default),
         options = CASE WHEN $14::boolean IS NULL THEN options ELSE jsonb_set(options, '{server_fallback}', to_jsonb($14::boolean)) END
       WHERE id = $1 RETURNING *`,
      [id, m.modelId ?? null, m.displayName ?? null, m.enabled ?? null, m.supportsVision ?? null, m.supportsReasoning ?? null,
        m.supportsNativeSearch ?? null, m.contextWindow ?? null, m.maxOutputTokens ?? null, m.inputPricePerMtok ?? null,
        m.outputPricePerMtok ?? null, m.kind ?? null, m.isDefault ?? null, m.serverFallback ?? null],
    );
    if (!r) throw notFound();
    await audit(tx, { actorId: session.user.id, action: "admin.model_updated", targetType: "model", targetId: id, metadata: m, ip });
    return r;
  });
  return ok({ model: row });
});

export const DELETE = route<P>({ auth: "admin" }, async ({ session, params, ip }) => {
  const id = uuid.parse(params.id);
  await asUser(session.user, async (tx) => {
    const r = await one(tx, "DELETE FROM models WHERE id = $1 RETURNING id", [id]);
    if (!r) throw notFound();
    await audit(tx, { actorId: session.user.id, action: "admin.model_deleted", targetType: "model", targetId: id, ip });
  });
  return ok();
});
