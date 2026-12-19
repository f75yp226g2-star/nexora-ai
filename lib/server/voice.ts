import "server-only";
import { env } from "./env";
import { asSystem, many } from "./db";
import { AppError } from "./errors";
import { isUsable, toProviderConfig, type ProviderRow } from "./ai/registry";
import { ProviderError, providerErrorFromStatus, type ProviderConfig } from "./ai/types";
import { readErrorDetail } from "./ai/sse";
import { pcmToWav, pickGeminiTtsModel } from "@/lib/voice-text";
import { GoogleGenAI } from "@google/genai";
import { mapError as mapGeminiError } from "./ai/google";

export const OPENAI_VOICES = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"];
export const REALTIME_VOICES = ["marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"];
export const GEMINI_VOICES = ["Kore", "Puck", "Charon", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"];

export type VoiceConfig = {
  /** "realtime": full-duplex WebRTC session; "turn": VAD → record → /api/voice/turn. */
  mode: "realtime" | "turn";
  /** Who speaks replies in turn mode: server TTS audio, or the browser's speech synthesis. */
  tts: "server" | "browser";
  voices: string[];
  defaultVoice: string | null;
};

function realtime() {
  const e = env();
  const key = e.REALTIME_API_KEY ?? e.OPENAI_API_KEY;
  if (!e.REALTIME_MODEL || !key) return null;
  return { model: e.REALTIME_MODEL, key, base: (e.REALTIME_API_URL ?? "https://api.openai.com/v1").replace(/\/+$/, ""), voice: e.REALTIME_VOICE ?? "marin" };
}

async function googleProvider(): Promise<ProviderConfig | null> {
  const rows = await asSystem((tx) => many<ProviderRow>(tx, "SELECT * FROM providers WHERE type = 'google' AND enabled ORDER BY created_at"));
  const p = rows.find(isUsable);
  return p ? toProviderConfig(p) : null;
}

/**
 * Gemini speech model for the AI voice. GEMINI_TTS_MODEL wins ("off" disables it); otherwise the
 * Google key's own model list is asked once an hour for a Flash TTS model. "Pro" TTS models are
 * never picked automatically: they have no free tier.
 */
const discovery = new Map<string, { model: string | null; at: number }>();
async function geminiTtsModel(p: ProviderConfig): Promise<string | null> {
  const configured = env().GEMINI_TTS_MODEL;
  if (configured) return configured;
  const key = `${p.id}:${p.baseUrl ?? ""}`;
  const hit = discovery.get(key);
  if (hit && Date.now() - hit.at < (hit.model ? 3600_000 : 600_000)) return hit.model;
  let model: string | null = null;
  try {
    const ai = new GoogleGenAI({ vertexai: false, apiKey: p.apiKey ?? "", ...(p.baseUrl ? { httpOptions: { baseUrl: p.baseUrl } } : {}) });
    const ids: string[] = [];
    const pager = await ai.models.list({ config: { pageSize: 100, abortSignal: AbortSignal.timeout(10_000) } });
    for await (const m of pager) if (m.name) ids.push(m.name.replace(/^models\//, ""));
    model = pickGeminiTtsModel(ids);
  } catch {
    model = null; // unreachable or bad key: the device voice is used; retried in 10 minutes
  }
  discovery.set(key, { model, at: Date.now() });
  return model;
}

/** After a quota / rate-limit answer, use the device voice for a while instead of failing every turn. */
let cooldownUntil = 0;
export function ttsCoolingDown() {
  return Date.now() < cooldownUntil;
}

async function tts(): Promise<{ kind: "openai"; url: string; key: string | null; model: string; voice: string } | { kind: "gemini"; provider: ProviderConfig; model: string; voice: string } | null> {
  const e = env();
  if (e.TTS_API_URL) return { kind: "openai", url: e.TTS_API_URL, key: e.TTS_API_KEY ?? null, model: e.TTS_MODEL ?? "gpt-4o-mini-tts", voice: e.TTS_VOICE ?? "alloy" };
  if (e.GEMINI_TTS_MODEL?.toLowerCase() === "off") return null;
  const provider = await googleProvider();
  if (!provider) return null;
  const model = await geminiTtsModel(provider);
  if (!model) return null;
  return { kind: "gemini", provider, model, voice: e.GEMINI_TTS_VOICE ?? "Kore" };
}

export async function voiceConfig(): Promise<VoiceConfig> {
  const rt = realtime();
  if (rt) return { mode: "realtime", tts: "server", voices: REALTIME_VOICES, defaultVoice: rt.voice };
  const t = ttsCoolingDown() ? null : await tts();
  if (!t) return { mode: "turn", tts: "browser", voices: [], defaultVoice: null };
  return { mode: "turn", tts: "server", voices: t.kind === "gemini" ? GEMINI_VOICES : OPENAI_VOICES, defaultVoice: t.voice };
}

/** Which server voice answers this turn: "openai" (per sentence), "gemini" (once per reply), or null. */
export async function serverTts(): Promise<"openai" | "gemini" | null> {
  if (ttsCoolingDown()) return null;
  return (await tts())?.kind ?? null;
}

type Tts = NonNullable<Awaited<ReturnType<typeof tts>>>;
export const TTS_TIMEOUT_MS = 25_000;

/**
 * Speech for one piece of text, as audio the browser can decode (MP3 or WAV). Bounded: no audio
 * after 25 s is an error ("tts_timeout"), never a hang. Gemini's speech models sometimes fail
 * transiently (5xx, or text instead of audio), so those get exactly one retry; quota and key
 * errors never do.
 */
export async function synthesize(text: string, lang: "ar" | "en", voice: string | null, signal: AbortSignal): Promise<{ mime: string; data: Buffer; model: string }> {
  const t = await tts();
  if (!t) throw new AppError("tts_unavailable", 503);
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(TTS_TIMEOUT_MS);
    try {
      return { ...(await synthesizeOnce(t, text, lang, voice, AbortSignal.any([signal, timeout]))), model: t.model };
    } catch (e) {
      if (signal.aborted) throw e;
      const err = timeout.aborted ? new ProviderError("tts_timeout", `no audio from ${t.model} after ${TTS_TIMEOUT_MS / 1000} s`) : e;
      const transient = err instanceof ProviderError && ["provider_unavailable", "provider_unreachable", "tts_no_audio"].includes(err.code);
      if (attempt === 0 && transient && t.kind === "gemini") continue;
      throw err;
    }
  }
}

async function synthesizeOnce(t: Tts, text: string, lang: "ar" | "en", voice: string | null, signal: AbortSignal): Promise<{ mime: string; data: Buffer }> {
  if (t.kind === "openai") {
    const v = voice && OPENAI_VOICES.includes(voice) ? voice : t.voice;
    let res: Response;
    try {
      res = await fetch(t.url, {
        method: "POST",
        signal,
        headers: { "content-type": "application/json", ...(t.key ? { authorization: `Bearer ${t.key}` } : {}) },
        body: JSON.stringify({
          model: t.model, voice: v, input: text, response_format: "mp3",
          ...(t.model.includes("gpt-4o") ? { instructions: lang === "ar" ? "Speak natural, warm Modern Standard Arabic at a conversational pace." : "Speak naturally and warmly at a conversational pace." } : {}),
        }),
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      throw new ProviderError("provider_unreachable", (e as Error).message);
    }
    if (!res.ok) {
      const err = providerErrorFromStatus(res.status, await readErrorDetail(res));
      if (err.code === "provider_quota_exceeded" || err.code === "provider_rate_limited") cooldownUntil = Date.now() + 60_000;
      throw err;
    }
    return { mime: res.headers.get("content-type")?.split(";")[0] || "audio/mpeg", data: Buffer.from(await res.arrayBuffer()) };
  }
  const v = voice && GEMINI_VOICES.includes(voice) ? voice : t.voice;
  const ai = new GoogleGenAI({ vertexai: false, apiKey: t.provider.apiKey ?? "", ...(t.provider.baseUrl ? { httpOptions: { baseUrl: t.provider.baseUrl } } : {}) });
  try {
    const r = await ai.models.generateContent({
      model: t.model,
      contents: [{ role: "user", parts: [{ text }] }],
      config: { abortSignal: signal, responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: v } } } },
    });
    const cand = r.candidates?.[0];
    const part = cand?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part?.inlineData?.data) {
      const said = cand?.content?.parts?.map((p) => p.text ?? "").join("").slice(0, 80);
      const why = r.promptFeedback?.blockReason ?? cand?.finishReason ?? "no candidates";
      throw new ProviderError("tts_no_audio", `${t.model} returned no audio (${why}${said ? `, text: "${said}"` : ""})`);
    }
    const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType ?? "")?.[1] ?? 24000);
    return { mime: "audio/wav", data: Buffer.from(pcmToWav(Buffer.from(part.inlineData.data, "base64"), rate)) };
  } catch (e) {
    if ((e as Error).name === "AbortError" || signal.aborted) throw e;
    const status = (e as { status?: number }).status;
    let err: unknown = e;
    try {
      mapGeminiError(e); // same quota / rate-limit / key reading as Gemini chat
    } catch (mapped) {
      err = mapped;
    }
    if (!(err instanceof ProviderError)) throw err;
    if (err.code === "provider_quota_exceeded") cooldownUntil = Date.now() + 10 * 60_000;
    else if (err.code === "provider_rate_limited") cooldownUntil = Date.now() + 60_000;
    if (status === 404) discovery.clear(); // model retired: look again next time
    throw err;
  }
}

/**
 * Realtime WebRTC: send the browser's SDP offer plus the session settings to the provider with
 * the server-side key ("unified interface"), and return the SDP answer. The browser never sees
 * a key; afterwards audio flows peer-to-peer between the browser and the provider.
 */
export async function realtimeAnswer(sdp: string, session: { instructions: string; voice: string | null; lang: "ar" | "en" }, signal: AbortSignal): Promise<{ sdp: string; model: string }> {
  const rt = realtime();
  if (!rt) throw new AppError("realtime_unavailable", 503);
  const voice = session.voice && REALTIME_VOICES.includes(session.voice) ? session.voice : rt.voice;
  const form = new FormData();
  form.set("sdp", sdp);
  form.set("session", JSON.stringify({
    type: "realtime",
    model: rt.model,
    instructions: session.instructions,
    audio: {
      input: {
        transcription: { model: "gpt-4o-mini-transcribe", language: session.lang },
        turn_detection: { type: "server_vad", silence_duration_ms: 500, create_response: true, interrupt_response: true },
      },
      output: { voice },
    },
  }));
  let res: Response;
  try {
    res = await fetch(`${rt.base}/realtime/calls`, { method: "POST", body: form, signal, headers: { authorization: `Bearer ${rt.key}` } });
  } catch (e) {
    if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw e;
    throw new ProviderError("provider_unreachable", (e as Error).message);
  }
  if (!res.ok) throw providerErrorFromStatus(res.status, await readErrorDetail(res));
  const answer = await res.text();
  if (!answer.startsWith("v=0")) throw new ProviderError("provider_bad_request", "no SDP answer");
  return { sdp: answer, model: rt.model };
}
