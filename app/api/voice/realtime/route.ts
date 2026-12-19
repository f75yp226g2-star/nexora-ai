import { z } from "zod";
import { body, route } from "@/lib/server/api";
import { asUser, many } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { getSettings } from "@/lib/server/settings";
import { assertWithinQuota, recordUsage } from "@/lib/server/usage";
import { buildSystemPrompt } from "@/lib/server/ai/context";
import { ProviderError } from "@/lib/server/ai/types";
import { realtimeAnswer } from "@/lib/server/voice";
import { captureError } from "@/lib/server/log";

export const runtime = "nodejs";
export const maxDuration = 30;

const schema = z.object({
  sdp: z.string().min(10).max(30_000).refine((s) => s.startsWith("v=0"), "not an SDP offer"),
  lang: z.enum(["ar", "en"]),
  voice: z.string().max(40).nullable().optional(),
});

/** Exchange the browser's WebRTC offer for the provider's answer, using the server-side key. */
export const POST = route({ auth: "user" }, async ({ req, session }) => {
  const user = session.user;
  const settings = await getSettings();
  if (!settings.features.voice) throw new AppError("feature_disabled", 403);
  await enforce(`realtime:${user.id}`, 20, 3600);
  await assertWithinQuota(user.id, user.role, settings);
  const input = await body(req, schema);
  const memories = user.memoryEnabled && settings.features.memory
    ? await asUser(user, (tx) => many<{ content: string }>(tx, "SELECT content FROM memories ORDER BY created_at LIMIT 100"))
    : [];
  const instructions = buildSystemPrompt({
    locale: input.lang, displayName: user.displayName, customInstructions: user.customInstructions,
    memories: memories.map((m) => m.content), now: new Date(), voice: input.lang,
  });
  try {
    const answer = await realtimeAnswer(input.sdp, { instructions, voice: input.voice ?? null, lang: input.lang }, AbortSignal.any([req.signal, AbortSignal.timeout(20_000)]));
    // Token usage is billed per audio minute by the provider; record the session for the audit trail.
    await recordUsage({ userId: user.id, modelId: null, modelLabel: answer.model, providerType: "openai", kind: "chat", tokensIn: 0, tokensOut: 0, costUsd: 0, success: true });
    return new Response(answer.sdp, { status: 201, headers: { "Content-Type": "application/sdp", "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof AppError) throw e;
    if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw new AppError("timeout", 504);
    if (e instanceof ProviderError) {
      if (e.code === "provider_bad_request" || e.code === "provider_unreachable") await captureError("realtime", e, {});
      throw new AppError(e.code, e.code === "provider_rate_limited" || e.code === "provider_quota_exceeded" ? 429 : 502);
    }
    await captureError("realtime", e, {});
    throw e;
  }
});
