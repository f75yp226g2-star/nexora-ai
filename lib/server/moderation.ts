import "server-only";
import { asSystem, many } from "./db";
import { AppError } from "./errors";
import { captureError } from "./log";
import type { PlatformSettings } from "./settings";
import { isUsable, toProviderConfig, type ProviderRow } from "./ai/registry";
import { openaiModerate } from "./ai/openai";

function normalize(s: string) {
  return s.normalize("NFKC").toLowerCase();
}

export function matchBlockedTerm(text: string, terms: string[]): string | null {
  const t = normalize(text);
  for (const term of terms) {
    const n = normalize(term.trim());
    if (n && t.includes(n)) return term;
  }
  return null;
}

async function report(userId: string, reason: "blocked_term" | "provider_moderation", excerpt: string, details: string) {
  await asSystem((tx) =>
    tx.query(
      `INSERT INTO abuse_reports (subject_user_id, source, reason, details, excerpt) VALUES ($1, 'automatic', $2, $3, $4)`,
      [userId, reason, details.slice(0, 2000), excerpt.slice(0, 2000)],
    ),
  );
}

/** Screens user input before it reaches a model. Throws content_blocked and files an automatic report. */
export async function moderateInput(userId: string, text: string, settings: PlatformSettings, signal: AbortSignal) {
  if (!text.trim()) return;
  const term = matchBlockedTerm(text, settings.moderation.blocked_terms);
  if (term) {
    await report(userId, "blocked_term", text, `term: ${term}`);
    throw new AppError("content_blocked", 400);
  }
  if (settings.moderation.provider_moderation) {
    const providers = await asSystem((tx) => many<ProviderRow>(tx, "SELECT * FROM providers WHERE type = 'openai' AND enabled"));
    const p = providers.find(isUsable);
    if (!p) return; // Admin UI shows that moderation needs an OpenAI provider.
    try {
      if (await openaiModerate(toProviderConfig(p), text, signal)) {
        await report(userId, "provider_moderation", text, "flagged by moderation API");
        throw new AppError("content_blocked", 400);
      }
    } catch (e) {
      if (e instanceof AppError) throw e;
      // Fail open on moderation outages so the service stays available, but record it.
      await captureError("moderation", e);
    }
  }
}
