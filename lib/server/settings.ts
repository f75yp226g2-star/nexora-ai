import "server-only";
import { z } from "zod";
import type { Tx } from "./db";
import { asSystem } from "./db";

/** Platform settings managed from the admin dashboard. Defaults apply until an admin saves. */
export const settingsSchema = z.object({
  features: z.object({
    registration_open: z.boolean(),
    web_search: z.boolean(),
    image_generation: z.boolean(),
    file_upload: z.boolean(),
    voice: z.boolean(),
    memory: z.boolean(),
    /** "Continue as guest" on the welcome screen. */
    guest_access: z.boolean(),
  }),
  limits: z.object({
    default_daily_tokens: z.number().int().min(0).max(1_000_000_000),
    requests_per_minute: z.number().int().min(1).max(10_000),
    daily_image_generations: z.number().int().min(0).max(10_000),
    max_upload_mb: z.number().int().min(1).max(100),
    max_files_per_message: z.number().int().min(1).max(20),
  }),
  moderation: z.object({
    blocked_terms: z.array(z.string().min(1).max(100)).max(500),
    provider_moderation: z.boolean(),
  }),
  search: z.object({
    provider: z.enum(["auto", "tavily", "brave", "native"]),
    max_results: z.number().int().min(1).max(10),
  }),
});

export type PlatformSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: PlatformSettings = {
  features: { registration_open: true, web_search: true, image_generation: true, file_upload: true, voice: true, memory: true, guest_access: true },
  limits: { default_daily_tokens: 200_000, requests_per_minute: 20, daily_image_generations: 20, max_upload_mb: 20, max_files_per_message: 5 },
  moderation: { blocked_terms: [], provider_moderation: false },
  search: { provider: "auto", max_results: 5 },
};

export async function getSettings(tx?: Tx): Promise<PlatformSettings> {
  const run = async (t: Tx) => {
    const r = await t.query("SELECT key, value FROM platform_settings");
    const stored = Object.fromEntries(r.rows.map((row) => [row.key, row.value]));
    const merged = {
      features: { ...DEFAULT_SETTINGS.features, ...(stored.features ?? {}) },
      limits: { ...DEFAULT_SETTINGS.limits, ...(stored.limits ?? {}) },
      moderation: { ...DEFAULT_SETTINGS.moderation, ...(stored.moderation ?? {}) },
      search: { ...DEFAULT_SETTINGS.search, ...(stored.search ?? {}) },
    };
    const parsed = settingsSchema.safeParse(merged);
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  };
  return tx ? run(tx) : asSystem(run);
}

export async function saveSettings(tx: Tx, value: PlatformSettings, actorId: string) {
  for (const key of Object.keys(value) as (keyof PlatformSettings)[]) {
    await tx.query(
      `INSERT INTO platform_settings (key, value, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(value[key]), actorId],
    );
  }
}
