import "server-only";
import { AppError } from "../errors";
import { env } from "../env";
import { recordUsage } from "../usage";
import { captureError } from "../log";
import type { SessionUser } from "../auth";
import { estimateCost, resolveModel } from "./registry";
import { googleTranscribe } from "./google";
import { openaiBase, openaiTranscribe } from "./openai";
import { ProviderError } from "./types";
import { AUDIO_MAX_BYTES, detectAudio } from "@/lib/audio-rules";

const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

/** Read and validate the `audio` part of a multipart request. */
export async function readAudio(req: Request, form?: FormData) {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > AUDIO_MAX_BYTES + 64 * 1024) throw new AppError("audio_too_large", 413, { maxMb: AUDIO_MAX_BYTES / 1024 / 1024 });
  let fd = form;
  if (!fd) {
    try {
      fd = await req.formData();
    } catch {
      throw new AppError("upload_malformed", 400);
    }
  }
  const file = fd.get("audio");
  if (!(file instanceof Blob)) throw new AppError("upload_malformed", 400);
  if (file.size === 0) throw new AppError("audio_empty", 400);
  if (file.size > AUDIO_MAX_BYTES) throw new AppError("audio_too_large", 413, { maxMb: AUDIO_MAX_BYTES / 1024 / 1024 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = detectAudio(bytes);
  if (!type) throw new AppError("audio_unsupported", 415);
  const langRaw = String(fd.get("lang") ?? "en");
  return { form: fd, bytes, type, lang: LANG.test(langRaw) ? langRaw : "en" };
}

/**
 * Speech-to-text. Order: TRANSCRIPTION_API_URL if set; else the selected (or default) chat
 * model's provider — Gemini transcribes with the same model, OpenAI / OpenAI-compatible
 * servers through /audio/transcriptions. No other provider or model is tried.
 */
export async function transcribe(user: SessionUser, audio: { bytes: Buffer; type: { mime: string; ext: string }; lang: string }, modelId: string | null, signal: AbortSignal): Promise<string> {
  const e = env();
  let usage: { modelId: string | null; label: string; provider: string; cost: number } = { modelId: null, label: e.TRANSCRIPTION_MODEL ?? "whisper-1", provider: "custom", cost: 0 };
  let result: { text: string; inputTokens: number; outputTokens: number };
  const { bytes, type, lang } = audio;
  try {
    if (e.TRANSCRIPTION_API_URL) {
      result = await openaiTranscribe({ url: e.TRANSCRIPTION_API_URL, apiKey: e.TRANSCRIPTION_API_KEY ?? null }, e.TRANSCRIPTION_MODEL ?? "whisper-1", bytes, type.mime, type.ext, lang, signal);
    } else {
      const resolved = (modelId && (await resolveModel(modelId, "chat"))) || (await resolveModel(null, "chat"));
      if (!resolved) throw new AppError("transcription_unavailable", 503);
      const { model, provider } = resolved;
      usage = { modelId: model.id, label: model.displayName, provider: provider.type, cost: 0 };
      if (provider.type === "google") {
        result = await googleTranscribe(provider, model.modelId, bytes, type.mime, lang, signal);
        usage.cost = estimateCost(model, result.inputTokens, result.outputTokens);
      } else if (provider.type === "openai" || provider.type === "openai_compatible") {
        const sttModel = e.TRANSCRIPTION_MODEL ?? "whisper-1";
        result = await openaiTranscribe({ url: `${openaiBase(provider)}/audio/transcriptions`, apiKey: provider.apiKey }, sttModel, bytes, type.mime, type.ext, lang, signal);
        usage.label = `${provider.name} · ${sttModel}`;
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
  return result.text;
}

export function formModelId(form: FormData): string | null {
  const v = form.get("modelId");
  return typeof v === "string" && /^[0-9a-f-]{36}$/.test(v) ? v : null;
}
