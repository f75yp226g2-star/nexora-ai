import { ok, route } from "@/lib/server/api";
import { AppError } from "@/lib/server/errors";
import { env } from "@/lib/server/env";
import { enforce } from "@/lib/server/rate-limit";
import { getSettings } from "@/lib/server/settings";
import { assertWithinQuota, recordUsage } from "@/lib/server/usage";
import { estimateCost, resolveModel } from "@/lib/server/ai/registry";
import { googleTranscribe } from "@/lib/server/ai/google";
import { openaiBase, openaiTranscribe } from "@/lib/server/ai/openai";
import { ProviderError } from "@/lib/server/ai/types";
import { captureError } from "@/lib/server/log";
import { AUDIO_MAX_BYTES, detectAudio } from "@/lib/audio-rules";

export const runtime = "nodejs";
export const maxDuration = 60;

const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

/**
 * Speech-to-text for browsers without the Web Speech API (some iOS Safari versions,
 * in-app WebViews, Firefox). The browser records with MediaRecorder and posts the audio
 * here as multipart form data: `audio` (the recording), `lang` (BCP-47) and optionally
 * `modelId` (the chat model the user has selected).
 *
 * Order: TRANSCRIPTION_API_URL if set; else the selected (or default) chat model's
 * provider — Gemini transcribes with the same model, OpenAI / OpenAI-compatible servers
 * through their /audio/transcriptions endpoint. No other provider or model is tried.
 */
export const POST = route({ auth: "user" }, async ({ req, session }) => {
  const user = session.user;
  const settings = await getSettings();
  if (!settings.features.voice) throw new AppError("feature_disabled", 403);
  await enforce(`transcribe:${user.id}`, 40, 3600);
  await assertWithinQuota(user.id, user.role, settings);

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > AUDIO_MAX_BYTES + 64 * 1024) throw new AppError("audio_too_large", 413, { maxMb: AUDIO_MAX_BYTES / 1024 / 1024 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new AppError("upload_malformed", 400);
  }
  const file = form.get("audio");
  if (!(file instanceof Blob)) throw new AppError("upload_malformed", 400);
  if (file.size === 0) throw new AppError("audio_empty", 400);
  if (file.size > AUDIO_MAX_BYTES) throw new AppError("audio_too_large", 413, { maxMb: AUDIO_MAX_BYTES / 1024 / 1024 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = detectAudio(bytes);
  if (!type) throw new AppError("audio_unsupported", 415);
  const langRaw = String(form.get("lang") ?? "en");
  const lang = LANG.test(langRaw) ? langRaw : "en";
  const modelIdRaw = form.get("modelId");
  const modelId = typeof modelIdRaw === "string" && /^[0-9a-f-]{36}$/.test(modelIdRaw) ? modelIdRaw : null;

  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(55_000)]);
  const e = env();
  let usage: { modelId: string | null; label: string; provider: string; cost: number } = { modelId: null, label: "transcription", provider: "custom", cost: 0 };
  let result: { text: string; inputTokens: number; outputTokens: number };

  try {
    if (e.TRANSCRIPTION_API_URL) {
      result = await openaiTranscribe({ url: e.TRANSCRIPTION_API_URL, apiKey: e.TRANSCRIPTION_API_KEY ?? null }, e.TRANSCRIPTION_MODEL ?? "whisper-1", bytes, type.mime, type.ext, lang, signal);
      usage.label = e.TRANSCRIPTION_MODEL ?? "whisper-1";
    } else {
      const resolved = (modelId && (await resolveModel(modelId, "chat"))) || (await resolveModel(null, "chat"));
      if (!resolved) throw new AppError("transcription_unavailable", 503);
      const { model, provider } = resolved;
      usage = { modelId: model.id, label: model.displayName, provider: provider.type, cost: 0 };
      if (provider.type === "google") {
        result = await googleTranscribe(provider, model.modelId, bytes, type.mime, lang, signal);
        usage = { modelId: model.id, label: model.displayName, provider: provider.type, cost: estimateCost(model, result.inputTokens, result.outputTokens) };
      } else if (provider.type === "openai" || provider.type === "openai_compatible") {
        const sttModel = e.TRANSCRIPTION_MODEL ?? "whisper-1";
        result = await openaiTranscribe({ url: `${openaiBase(provider)}/audio/transcriptions`, apiKey: provider.apiKey }, sttModel, bytes, type.mime, type.ext, lang, signal);
        usage = { modelId: model.id, label: `${provider.name} · ${sttModel}`, provider: provider.type, cost: 0 };
      } else {
        throw new AppError("transcription_unavailable", 503, { provider: provider.type });
      }
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    await recordUsage({ userId: user.id, modelId: usage.modelId, modelLabel: usage.label, providerType: usage.provider, kind: "chat", tokensIn: 0, tokensOut: 0, costUsd: 0, success: false });
    if ((err as Error).name === "AbortError" || (err as Error).name === "TimeoutError") throw new AppError("timeout", 504);
    if (err instanceof ProviderError) {
      if (err.code === "transcription_unsupported") throw new AppError("transcription_unavailable", 503);
      if (err.code === "provider_bad_request" || err.code === "provider_unreachable") await captureError("transcribe", err, { provider: usage.provider });
      throw new AppError(err.code, err.code === "provider_rate_limited" || err.code === "provider_quota_exceeded" ? 429 : 502);
    }
    await captureError("transcribe", err, {});
    throw err;
  }
  await recordUsage({
    userId: user.id, modelId: usage.modelId, modelLabel: usage.label, providerType: usage.provider, kind: "chat",
    tokensIn: result.inputTokens, tokensOut: result.outputTokens, costUsd: usage.cost, success: true,
  });
  return ok({ text: result.text });
});
