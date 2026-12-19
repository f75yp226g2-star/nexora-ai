import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asUser, many, one } from "@/lib/server/db";
import { encryptString } from "@/lib/server/crypto";
import { AppError } from "@/lib/server/errors";
import { audit } from "@/lib/server/log";
import { publicProvider, validateBaseUrl } from "@/lib/server/admin-providers";
import type { ModelRow, ProviderRow } from "@/lib/server/ai/registry";

export const GET = route({ auth: "admin" }, async ({ session }) => {
  const data = await asUser(session.user, async (tx) => ({
    providers: (await many<ProviderRow>(tx, "SELECT * FROM providers ORDER BY created_at")).map(publicProvider),
    models: await many<ModelRow>(tx, "SELECT * FROM models ORDER BY sort_order, display_name"),
  }));
  return ok(data);
});

const schema = z.object({
  type: z.enum(["anthropic", "openai", "google", "openai_compatible"]),
  name: z.string().trim().min(1).max(80),
  baseUrl: z.string().trim().max(500).optional().nullable(),
  apiKey: z.string().trim().max(500).optional().nullable(),
});

export const POST = route({ auth: "admin" }, async ({ req, session, ip }) => {
  const input = await body(req, schema);
  const baseUrl = validateBaseUrl(input.baseUrl);
  if (input.type === "openai_compatible" && !baseUrl) throw new AppError("validation");
  const row = await asUser(session.user, async (tx) => {
    const r = await one<ProviderRow>(
      tx,
      `INSERT INTO providers (type, name, base_url, api_key_enc, api_key_hint) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [input.type, input.name, baseUrl, input.apiKey ? encryptString(input.apiKey) : null, input.apiKey ? input.apiKey.slice(-4) : null],
    );
    await audit(tx, { actorId: session.user.id, action: "admin.provider_created", targetType: "provider", targetId: r!.id, metadata: { type: input.type, name: input.name, keyStored: Boolean(input.apiKey) }, ip });
    return r!;
  });
  return ok({ provider: publicProvider(row) });
});
