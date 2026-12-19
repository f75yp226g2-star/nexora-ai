import { z } from "zod";
import { body, ok, route, uuid } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { notFound } from "@/lib/server/errors";
import { encryptString } from "@/lib/server/crypto";
import { audit } from "@/lib/server/log";
import { publicProvider, validateBaseUrl } from "@/lib/server/admin-providers";
import type { ProviderRow } from "@/lib/server/ai/registry";

type P = { id: string };

const schema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  baseUrl: z.string().trim().max(500).nullable().optional(),
  apiKey: z.string().trim().min(1).max(500).optional(),
  clearKey: z.boolean().optional(),
  enabled: z.boolean().optional(),
});

export const PATCH = route<P>({ auth: "admin" }, async ({ req, session, params, ip }) => {
  const id = uuid.parse(params.id);
  const input = await body(req, schema);
  const baseUrl = input.baseUrl === undefined ? undefined : validateBaseUrl(input.baseUrl);
  const row = await asUser(session.user, async (tx) => {
    const r = await one<ProviderRow>(
      tx,
      `UPDATE providers SET
         name = COALESCE($2, name),
         base_url = CASE WHEN $3 THEN $4 ELSE base_url END,
         api_key_enc = CASE WHEN $5 THEN NULL WHEN $6::text IS NOT NULL THEN $6 ELSE api_key_enc END,
         api_key_hint = CASE WHEN $5 THEN NULL WHEN $7::text IS NOT NULL THEN $7 ELSE api_key_hint END,
         enabled = COALESCE($8, enabled)
       WHERE id = $1 RETURNING *`,
      [
        id, input.name ?? null, baseUrl !== undefined, baseUrl ?? null, input.clearKey === true,
        input.apiKey ? encryptString(input.apiKey) : null, input.apiKey ? input.apiKey.slice(-4) : null, input.enabled ?? null,
      ],
    );
    if (!r) throw notFound();
    await audit(tx, {
      actorId: session.user.id, action: "admin.provider_updated", targetType: "provider", targetId: id, ip,
      metadata: { name: input.name, baseUrl, enabled: input.enabled, keyChanged: Boolean(input.apiKey), keyCleared: Boolean(input.clearKey) },
    });
    return r;
  });
  return ok({ provider: publicProvider(row) });
});

export const DELETE = route<P>({ auth: "admin" }, async ({ session, params, ip }) => {
  const id = uuid.parse(params.id);
  await asUser(session.user, async (tx) => {
    const r = await one(tx, "DELETE FROM providers WHERE id = $1 RETURNING id", [id]);
    if (!r) throw notFound();
    await audit(tx, { actorId: session.user.id, action: "admin.provider_deleted", targetType: "provider", targetId: id, ip });
  });
  return ok();
});
