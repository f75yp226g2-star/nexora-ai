import { ok, route } from "@/lib/server/api";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { getSettings } from "@/lib/server/settings";
import { assertWithinQuota } from "@/lib/server/usage";
import { formModelId, readAudio, transcribe } from "@/lib/server/ai/transcribe";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Speech-to-text for browsers without the Web Speech API (some iOS Safari versions,
 * in-app WebViews, Firefox). Multipart: `audio`, `lang` (BCP-47), optional `modelId`.
 */
export const POST = route({ auth: "user" }, async ({ req, session }) => {
  const user = session.user;
  const settings = await getSettings();
  if (!settings.features.voice) throw new AppError("feature_disabled", 403);
  await enforce(`transcribe:${user.id}`, 40, 3600);
  await assertWithinQuota(user.id, user.role, settings);
  const audio = await readAudio(req);
  const text = await transcribe(user, audio, formModelId(audio.form), AbortSignal.any([req.signal, AbortSignal.timeout(55_000)]));
  return ok({ text: text.trim() });
});
