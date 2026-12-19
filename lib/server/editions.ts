import "server-only";
import { z } from "zod";
import { EDITIONS, type EditionId, type PublicEdition } from "@/lib/editions";
import type { PublicModel } from "@/lib/types";
import { asSystem, one, type Tx } from "./db";

export const EDITIONS_KEY = "editions";

/** Stored mapping: edition id → chat model id (or null = use the default model). */
export const editionMapSchema = z.partialRecord(z.enum(EDITIONS), z.string().uuid().nullable());
export type EditionMap = Partial<Record<EditionId, string | null>>;

export async function getEditionMap(tx?: Tx): Promise<EditionMap> {
  const run = async (t: Tx) => {
    const row = await one<{ value: unknown }>(t, "SELECT value FROM platform_settings WHERE key = $1", [EDITIONS_KEY]);
    const parsed = editionMapSchema.safeParse(row?.value ?? {});
    return parsed.success ? (parsed.data as EditionMap) : {};
  };
  return tx ? run(tx) : asSystem(run);
}

export async function saveEditionMap(tx: Tx, map: EditionMap, actorId: string | null) {
  await tx.query(
    `INSERT INTO platform_settings (key, value, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [EDITIONS_KEY, JSON.stringify(map), actorId],
  );
}

/** Editions with the enabled chat model behind each; a mapping to a disabled/removed model reads as fallback. */
export function resolveEditions(map: EditionMap, models: PublicModel[]): PublicEdition[] {
  const chat = new Map(models.filter((m) => m.kind === "chat").map((m) => [m.id, m]));
  return EDITIONS.map((id) => {
    const m = map[id] ? chat.get(map[id]!) : undefined;
    return { id, model: m ? { id: m.id, name: m.name, provider: m.provider } : null };
  });
}
