/**
 * NEXORA editions shown in the edition selector. To add a future edition, append an id
 * here (and, optionally, map it to a model in Admin → Settings → Editions). An edition
 * is a label the user picks; what actually answers is always a real, configured model:
 * either the one an admin mapped to the edition, or the platform default (shown as a
 * "fallback" badge). Nothing pretends a model exists when it does not.
 */
export const EDITIONS = ["3.5", "4.5", "5", "6", "6.5"] as const;
export type EditionId = (typeof EDITIONS)[number];
export const DEFAULT_EDITION: EditionId = "3.5";
export const EDITION_STORAGE_KEY = "nexora_edition";

export function isEdition(v: unknown): v is EditionId {
  return typeof v === "string" && (EDITIONS as readonly string[]).includes(v);
}

/** Edition as resolved for the UI: the real model behind it, or null when it falls back to the default. */
export type PublicEdition = { id: EditionId; model: { id: string; name: string; provider: string } | null };
