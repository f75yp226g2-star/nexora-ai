import { route } from "@/lib/server/api";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { getSettings } from "@/lib/server/settings";
import { beginChatTurn, chatInputSchema, type ChatEvent } from "@/lib/server/chat-turn";
import { formModelId, readAudio, transcribe } from "@/lib/server/ai/transcribe";
import { serverTts, synthesize } from "@/lib/server/voice";
import { captureError, log } from "@/lib/server/log";
import { ProviderError } from "@/lib/server/ai/types";
import { SentenceSplitter } from "@/lib/voice-text";
import type { VoiceEvent } from "@/lib/voice-events";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * One spoken turn (turn-based Voice Mode): speech-to-text → chat (the same pipeline as typed
 * messages, with spoken-style instructions) → text-to-speech per sentence, streamed as NDJSON
 * so the first sentence plays while the rest is still being written.
 *
 * Multipart fields: audio, lang (ar|en), voice?, modelId?, edition?, conversationId?,
 * temporary ("true"), history (JSON, temporary chats only).
 */
export const POST = route({ auth: "user" }, async ({ req, session }) => {
  const user = session.user;
  const settings = await getSettings();
  if (!settings.features.voice) throw new AppError("feature_disabled", 403);
  await enforce(`voiceturn:${user.id}`, 240, 3600);
  const audio = await readAudio(req);
  const f = audio.form;
  const lang = f.get("lang") === "ar" ? "ar" : "en";
  const voice = typeof f.get("voice") === "string" ? String(f.get("voice")).slice(0, 40) : null;
  let history: unknown = [];
  try {
    history = JSON.parse(String(f.get("history") ?? "[]"));
  } catch {
    throw new AppError("validation", 400);
  }
  const parsed = chatInputSchema.safeParse({
    conversationId: f.get("conversationId") || undefined,
    modelId: formModelId(f) ?? undefined,
    edition: f.get("edition") || undefined,
    temporary: f.get("temporary") === "true",
    history,
    voice: lang,
  });
  if (!parsed.success) throw new AppError("validation", 400);

  const text = (await transcribe(user, { ...audio, lang }, parsed.data.modelId ?? null, AbortSignal.any([req.signal, AbortSignal.timeout(55_000)]))).trim();
  if (!text) throw new AppError("voice_no_speech", 422);
  const turn = await beginChatTurn(user, settings, { ...parsed.data, message: text }, req.signal);
  const ttsKind = await serverTts();

  const encoder = new TextEncoder();
  const ttsAbort = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: VoiceEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          // client went away
        }
      };
      send({ t: "transcript", text });
      send({ t: "voice", tts: ttsKind ? "server" : "browser" });

      const splitter = new SentenceSplitter();
      let seq = 0;
      let chain: Promise<void> = Promise.resolve();
      let ttsFailed = false;
      const speak = (sentence: string) => {
        const n = seq++;
        if (!ttsKind || ttsFailed) return void (chain = chain.then(() => send({ t: "say", seq: n, text: sentence })));
        if (ttsKind === "gemini") send({ t: "speech", status: "preparing" });
        // Synthesis starts immediately; results are sent in order.
        const audioP = synthesize(sentence, lang, voice, ttsAbort.signal).then((a) => a, (e: unknown) => e as Error);
        chain = chain.then(async () => {
          const a = await audioP;
          if (a instanceof Error) {
            if (ttsAbort.signal.aborted) return;
            if (!ttsFailed) {
              ttsFailed = true;
              const code = a instanceof ProviderError || a instanceof AppError ? a.code : "tts_failed";
              // Every speech failure is logged with the provider's exact reason and a ref the user sees.
              const ref = await captureError("tts", a, { code, ttsKind, lang, chars: sentence.length });
              send({ t: "tts_error", code, ref });
            }
            send({ t: "say", seq: n, text: sentence }); // the browser speaks it instead
            return;
          }
          log("info", "tts ok", { model: a.model, bytes: a.data.length, chars: sentence.length });
          send({ t: "audio", seq: n, mime: a.mime, data: a.data.toString("base64"), text: sentence });
        });
      };

      // Gemini's free tier allows few speech requests per minute, so its voice reads the whole
      // (short, spoken-style) reply in one request; other providers speak sentence by sentence.
      const whole: string[] = [];
      const queue = (sentence: string) => (ttsKind === "gemini" ? void whole.push(sentence) : speak(sentence));
      let done: ChatEvent | null = null;
      await turn.run((e) => {
        if (e.t === "done") return void (done = e); // sent after the last audio
        send(e);
        if (e.t === "text") splitter.push(e.text).forEach(queue);
      });
      splitter.flush().forEach(queue);
      if (whole.length) speak(whole.join(" "));
      await chain;
      if (done) send(done);
      try {
        controller.close();
      } catch {
        // already closed
      }
    },
    cancel() {
      turn.abort();
      ttsAbort.abort();
    },
  });
  req.signal.addEventListener("abort", () => ttsAbort.abort(), { once: true });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
});
