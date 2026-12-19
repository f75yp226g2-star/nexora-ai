import "server-only";
import { env } from "./env";
import { asSystem, many } from "./db";
import { AppError } from "./errors";
import { isUsable, toProviderConfig, type ProviderRow } from "./ai/registry";
import { ProviderError, providerErrorFromStatus, type ProviderConfig } from "./ai/types";
import { readErrorDetail } from "./ai/sse";
import { pcmToWav } from "@/lib/voice-text";
import { GoogleGenAI } from "@google/genai";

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

async function tts(): Promise<{ kind: "openai"; url: string; key: string | null; model: string; voice: string } | { kind: "gemini"; provider: ProviderConfig; model: string; voice: string } | null> {
  const e = env();
  if (e.TTS_API_URL) return { kind: "openai", url: e.TTS_API_URL, key: e.TTS_API_KEY ?? null, model: e.TTS_MODEL ?? "gpt-4o-mini-tts", voice: e.TTS_VOICE ?? "alloy" };
  if (e.GEMINI_TTS_MODEL) {
    const provider = await googleProvider();
    if (provider) return { kind: "gemini", provider, model: e.GEMINI_TTS_MODEL, voice: e.GEMINI_TTS_VOICE ?? "Kore" };
  }
  return null;
}

export async function voiceConfig(): Promise<VoiceConfig> {
  const rt = realtime();
  if (rt) return { mode: "realtime", tts: "server", voices: REALTIME_VOICES, defaultVoice: rt.voice };
  const t = await tts();
  if (!t) return { mode: "turn", tts: "browser", voices: [], defaultVoice: null };
  return { mode: "turn", tts: "server", voices: t.kind === "gemini" ? GEMINI_VOICES : OPENAI_VOICES, defaultVoice: t.voice };
}

export async function hasServerTts() {
  return (await tts()) !== null;
}

/** One sentence of speech. Returns audio the browser can decode (MP3 or WAV). */
export async function synthesize(text: string, lang: "ar" | "en", voice: string | null, signal: AbortSignal): Promise<{ mime: string; data: Buffer }> {
  const t = await tts();
  if (!t) throw new AppError("tts_unavailable", 503);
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
    if (!res.ok) throw providerErrorFromStatus(res.status, await readErrorDetail(res));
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
    const part = r.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part?.inlineData?.data) throw new ProviderError("provider_bad_request", "no audio returned");
    const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType ?? "")?.[1] ?? 24000);
    return { mime: "audio/wav", data: Buffer.from(pcmToWav(Buffer.from(part.inlineData.data, "base64"), rate)) };
  } catch (e) {
    if (e instanceof ProviderError || (e as Error).name === "AbortError") throw e;
    const status = (e as { status?: number }).status;
    throw status ? providerErrorFromStatus(status, (e as Error).message) : new ProviderError("provider_unreachable", (e as Error).message);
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
