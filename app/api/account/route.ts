import { NextResponse } from "next/server";
import { z } from "zod";
import { body, route } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { displayNameSchema, localeSchema } from "@/lib/validation";
import { LOCALE_COOKIE } from "@/lib/i18n/config";
import { isProd } from "@/lib/server/env";
import { preferencesPatchSchema } from "@/lib/preferences";

const schema = z.object({
  displayName: displayNameSchema.optional(),
  locale: localeSchema.optional(),
  theme: z.enum(["system", "dark", "light"]).optional(),
  memoryEnabled: z.boolean().optional(),
  saveHistory: z.boolean().optional(),
  customInstructions: z.string().max(4000).optional(),
  defaultModelId: z.string().uuid().nullable().optional(),
  preferences: preferencesPatchSchema.optional(),
});

export const PATCH = route({ auth: "user", verified: false }, async ({ req, session }) => {
  const input = await body(req, schema);
  await asUser(session.user, async (tx) => {
    if (input.defaultModelId) {
      const m = await one(tx, "SELECT 1 FROM models WHERE id = $1 AND kind = 'chat' AND enabled", [input.defaultModelId]);
      if (!m) throw new AppError("model_unavailable");
    }
    await tx.query(
      `UPDATE users SET
         display_name = COALESCE($2, display_name), locale = COALESCE($3, locale), theme = COALESCE($4, theme),
         memory_enabled = COALESCE($5, memory_enabled), save_history = COALESCE($6, save_history),
         custom_instructions = COALESCE($7, custom_instructions),
         default_model_id = CASE WHEN $8 THEN $9::uuid ELSE default_model_id END,
         preferences = preferences || COALESCE($10::jsonb, '{}'::jsonb)
       WHERE id = $1`,
      [
        session.user.id, input.displayName ?? null, input.locale ?? null, input.theme ?? null, input.memoryEnabled ?? null,
        input.saveHistory ?? null, input.customInstructions ?? null, input.defaultModelId !== undefined, input.defaultModelId ?? null,
        input.preferences ? JSON.stringify(input.preferences) : null,
      ],
    );
  });
  const res = NextResponse.json({ ok: true });
  if (input.locale) res.cookies.set({ name: LOCALE_COOKIE, value: input.locale, path: "/", sameSite: "lax", secure: isProd(), maxAge: 365 * 86400 });
  return res;
});
