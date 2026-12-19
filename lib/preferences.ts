import { z } from "zod";

/** Per-user interface and chat preferences, stored in users.preferences (jsonb). Shared by server and client. */
export const TONES = ["default", "concise", "detailed", "friendly", "professional"] as const;
export type Tone = (typeof TONES)[number];

export const preferencesSchema = z.object({
  fontSize: z.enum(["sm", "md", "lg"]),
  density: z.enum(["compact", "comfortable"]),
  streamResponses: z.boolean(),
  enterToSend: z.boolean(),
  tone: z.enum(TONES),
});
export type UserPreferences = z.infer<typeof preferencesSchema>;

export const DEFAULT_PREFERENCES: UserPreferences = {
  fontSize: "md",
  density: "comfortable",
  streamResponses: true,
  enterToSend: true,
  tone: "default",
};

/** Partial update accepted from the account API; unknown keys are rejected. */
export const preferencesPatchSchema = preferencesSchema.partial().strict();

/** Merges stored (possibly old or partial) JSON with defaults, dropping anything invalid. */
export function normalizePreferences(raw: unknown): UserPreferences {
  const out: UserPreferences = { ...DEFAULT_PREFERENCES };
  if (!raw || typeof raw !== "object") return out;
  for (const key of Object.keys(DEFAULT_PREFERENCES) as (keyof UserPreferences)[]) {
    const r = preferencesSchema.shape[key].safeParse((raw as Record<string, unknown>)[key]);
    if (r.success) (out as Record<string, unknown>)[key] = r.data;
  }
  return out;
}
