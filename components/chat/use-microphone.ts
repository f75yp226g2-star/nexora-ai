"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "@/lib/client/api";
import { createRecognition } from "@/lib/client/speech";
import {
  MIC_ERROR_MS, SPEECH_START_TIMEOUT_MS, STOP_GRACE_MS, VAD_NO_SPEECH_MS, VAD_SILENCE_MS,
  mediaErrorCode, micSupport, pickEngine, rms, speechErrorCode, unsupportedCode,
  type MicEngine, type MicMode, type MicState,
} from "@/lib/client/microphone";
import { AUDIO_MAX_MS, extensionForMime, pickRecorderMime } from "@/lib/audio-rules";

type Recognition = NonNullable<ReturnType<typeof createRecognition>> & {
  abort?: () => void;
  onstart?: (() => void) | null;
  onaudiostart?: (() => void) | null;
};

/** One microphone session. Everything it owns is released in exactly one place: `finish`. */
type Session = {
  id: number;
  mode: MicMode;
  engine: MicEngine;
  startedAt: number;
  heard: string;
  timers: ReturnType<typeof setTimeout>[];
  rec?: Recognition;
  started?: boolean;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  chunks: Blob[];
  stopping?: boolean;
  transcribing?: boolean;
  upload?: AbortController;
  audioCtx?: AudioContext;
  vadFrame?: number;
};

export type MicOptions = {
  lang: string;
  modelId: string | null;
  /** Live transcript of this session (speech engine: interim + final results). */
  onTranscript: (text: string) => void;
  /** Final transcript once the session ends with text. */
  onFinal: (text: string, mode: MicMode) => void;
  onError: (code: string) => void;
};

/** Set when Web Speech is present but unusable here (iOS dictation off, stuck WebView): use the recorder. */
let speechBroken = false;

/**
 * Microphone state machine: idle → listening → (processing →) idle, or → error → idle after
 * 1.8 s. A lock prevents concurrent start() calls; every end path (result, error, abort,
 * permission denial, stuck engine, unmount, page hidden) runs the same cleanup, so the button
 * can never stay stuck on "Listening…".
 */
export function useMicrophone(opts: MicOptions) {
  const [state, setState] = useState<MicState>("idle");
  const [mode, setMode] = useState<MicMode | null>(null);
  const [engine, setEngine] = useState<MicEngine | null>(null);
  const [supported, setSupported] = useState(false);
  const o = useRef(opts);
  o.current = opts;
  const lock = useRef(false);
  const session = useRef<Session | null>(null);
  const seq = useRef(0);
  const errTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const s = micSupport();
    setSupported(s.speech || s.recorder);
    setEngine(pickEngine(s, speechBroken));
  }, []);

  const clearError = () => {
    if (errTimer.current) clearTimeout(errTimer.current);
    errTimer.current = null;
  };

  /** Release everything the session holds. Safe to call more than once. */
  const release = (s: Session) => {
    s.timers.forEach(clearTimeout);
    s.timers = [];
    if (s.vadFrame) cancelAnimationFrame(s.vadFrame);
    s.vadFrame = undefined;
    if (s.rec) {
      s.rec.onresult = s.rec.onerror = s.rec.onend = null;
      s.rec.onstart = s.rec.onaudiostart = null;
      try {
        s.rec.abort?.();
      } catch {
        /* already stopped */
      }
      s.rec = undefined;
    }
    if (s.recorder) {
      s.recorder.ondataavailable = s.recorder.onstop = s.recorder.onerror = null;
      try {
        if (s.recorder.state !== "inactive") s.recorder.stop();
      } catch {
        /* already stopped */
      }
      s.recorder = undefined;
    }
    s.stream?.getTracks().forEach((t) => t.stop());
    s.stream = undefined;
    s.audioCtx?.close().catch(() => {});
    s.audioCtx = undefined;
    s.upload?.abort();
    s.upload = undefined;
  };

  /** The single exit of every session. `error` shows the red state for 1.8 s. */
  const finish = useCallback((s: Session, outcome: { text?: string; error?: string; silent?: boolean }) => {
    if (session.current !== s) return; // a stale callback from an earlier session
    session.current = null;
    release(s);
    lock.current = false;
    clearError();
    if (outcome.error) {
      setState("error");
      errTimer.current = setTimeout(() => {
        errTimer.current = null;
        setState("idle");
        setMode(null);
      }, MIC_ERROR_MS);
      if (!outcome.silent) o.current.onError(outcome.error);
      return;
    }
    setState("idle");
    setMode(null);
    const text = outcome.text?.trim();
    if (text) o.current.onFinal(text, s.mode);
  }, []);

  const later = (s: Session, ms: number, fn: () => void) => {
    s.timers.push(setTimeout(() => session.current === s && fn(), ms));
  };

  // --- MediaRecorder + /api/transcribe -------------------------------------------------
  const transcribe = useCallback(async (s: Session, mime: string) => {
    if (session.current !== s || s.transcribing) return;
    s.transcribing = true;
    s.timers.forEach(clearTimeout);
    s.timers = [];
    if (s.vadFrame) cancelAnimationFrame(s.vadFrame);
    s.stream?.getTracks().forEach((t) => t.stop());
    const blob = new Blob(s.chunks, { type: mime || "audio/webm" });
    if (blob.size < 1200) return finish(s, { error: "voice_no_speech" });
    setState("processing");
    const fd = new FormData();
    fd.append("audio", blob, `speech.${extensionForMime(blob.type)}`);
    fd.append("lang", o.current.lang);
    if (o.current.modelId) fd.append("modelId", o.current.modelId);
    s.upload = new AbortController();
    later(s, 65_000, () => s.upload?.abort());
    try {
      const r = await api<{ text: string }>("/api/transcribe", { body: fd, signal: s.upload.signal });
      if (session.current !== s) return;
      const text = (r.text ?? "").trim();
      if (!text) return finish(s, { error: "voice_no_speech" });
      o.current.onTranscript(text);
      finish(s, { text });
    } catch (e) {
      if (session.current !== s) return;
      if ((e as Error).name === "AbortError") return finish(s, { error: "timeout" });
      finish(s, { error: e instanceof ApiError ? e.code : "voice_failed" });
    }
  }, [finish]);

  /** Voice mode: stop by itself after the speaker pauses, like the Web Speech engine does. */
  const watchSilence = (s: Session, stream: MediaStream) => {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      void ctx.resume?.();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      s.audioCtx = ctx;
      const buf = new Float32Array(analyser.fftSize);
      const t0 = performance.now();
      let lastVoice = 0;
      const tick = () => {
        if (session.current !== s || s.stopping) return;
        analyser.getFloatTimeDomainData(buf);
        const now = performance.now();
        if (rms(buf) > 0.02) lastVoice = now;
        if ((lastVoice && now - lastVoice > VAD_SILENCE_MS) || (!lastVoice && now - t0 > VAD_NO_SPEECH_MS)) return stopRef.current();
        s.vadFrame = requestAnimationFrame(tick);
      };
      s.vadFrame = requestAnimationFrame(tick);
    } catch {
      /* no level metering: the user taps to stop */
    }
  };

  const startRecorder = useCallback(async (s: Session) => {
    s.engine = "recorder";
    setEngine("recorder");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      return finish(s, { error: mediaErrorCode(e) });
    }
    if (session.current !== s) {
      stream.getTracks().forEach((t) => t.stop()); // cancelled while the permission prompt was open
      return;
    }
    s.stream = stream;
    const mime = pickRecorderMime((t) => MediaRecorder.isTypeSupported(t));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch (e) {
      return finish(s, { error: mediaErrorCode(e) });
    }
    s.recorder = recorder;
    recorder.ondataavailable = (e) => e.data.size && s.chunks.push(e.data);
    recorder.onerror = () => finish(s, { error: "voice_failed" });
    recorder.onstop = () => void transcribe(s, recorder.mimeType || mime);
    // Mic unplugged, call started, iOS interruption: end cleanly with what was recorded.
    stream.getAudioTracks().forEach((t) => (t.onended = () => stopRef.current()));
    try {
      recorder.start(1000);
    } catch (e) {
      return finish(s, { error: mediaErrorCode(e) });
    }
    later(s, AUDIO_MAX_MS, () => stopRef.current());
    if (s.mode === "voice") watchSilence(s, stream);
  }, [finish, transcribe]);

  // --- Web Speech API ------------------------------------------------------------------
  const startSpeech = useCallback((s: Session) => {
    const rec = createRecognition(o.current.lang) as Recognition | null;
    if (!rec) {
      speechBroken = true;
      return void startRecorder(s);
    }
    s.rec = rec;
    // Voice mode ends after one utterance; dictation keeps listening until stopped.
    rec.continuous = s.mode === "dictate";
    const started = () => {
      s.started = true;
    };
    rec.onstart = started;
    rec.onaudiostart = started;
    rec.onresult = (e) => {
      started();
      let finalText = "";
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      s.heard = finalText || interim;
      o.current.onTranscript(finalText + interim);
    };
    rec.onerror = (e) => {
      const code = speechErrorCode(e.error);
      // Speech service unavailable here, but the microphone itself may work: record instead.
      if (code === "voice_service_off" && !s.heard && micSupport().recorder) {
        speechBroken = true;
        release(s);
        return void startRecorder(s);
      }
      if (code === null) return finish(s, { text: s.mode === "dictate" ? s.heard : "" });
      finish(s, { error: code });
    };
    rec.onend = () => finish(s, { text: s.heard });
    try {
      rec.start();
    } catch {
      return finish(s, { error: "voice_failed" });
    }
    // Some WebViews expose the API but never start: fall back to recording.
    later(s, SPEECH_START_TIMEOUT_MS, () => {
      if (s.started) return;
      speechBroken = true;
      if (micSupport().recorder) {
        release(s);
        void startRecorder(s);
      } else finish(s, { error: "voice_failed" });
    });
    later(s, AUDIO_MAX_MS, () => stopRef.current());
  }, [finish, startRecorder]);

  // --- Public controls -----------------------------------------------------------------
  const stop = useCallback(() => {
    const s = session.current;
    if (!s || s.stopping) return;
    s.stopping = true;
    if (s.rec) {
      try {
        s.rec.stop();
      } catch {
        return finish(s, { text: s.heard });
      }
      // iOS Safari sometimes never fires onend after stop(): close the session anyway.
      later(s, STOP_GRACE_MS, () => finish(s, { text: s.heard }));
    } else if (s.recorder && s.recorder.state !== "inactive") {
      const mime = s.recorder.mimeType;
      try {
        s.recorder.stop();
      } catch {
        return void transcribe(s, mime);
      }
      later(s, STOP_GRACE_MS * 2, () => void transcribe(s, mime));
    } else if (!s.upload) {
      finish(s, {}); // still waiting for the permission prompt
    }
  }, [finish, transcribe]);
  const stopRef = useRef(stop);
  stopRef.current = stop;

  /** Abandon the session without a result (unmount, sending a message). */
  const cancel = useCallback(() => {
    const s = session.current;
    if (s) finish(s, {});
  }, [finish]);

  const start = useCallback((m: MicMode) => {
    // Toggle: a second tap while listening stops; taps while starting or transcribing are ignored.
    if (session.current) {
      // The second tap of a double tap (< 400 ms) is not a stop request.
      if (session.current.mode === m && !session.current.transcribing && Date.now() - session.current.startedAt > 400) stop();
      return;
    }
    if (lock.current) return;
    lock.current = true;
    clearError();
    const support = micSupport();
    const eng = pickEngine(support, speechBroken);
    const s: Session = { id: ++seq.current, mode: m, engine: eng ?? "speech", startedAt: Date.now(), heard: "", timers: [], chunks: [] };
    session.current = s;
    setMode(m);
    if (!eng) return finish(s, { error: unsupportedCode(support) });
    setEngine(eng);
    setState("listening");
    if (eng === "speech") startSpeech(s);
    else void startRecorder(s);
  }, [finish, startRecorder, startSpeech, stop]);

  // iOS stops audio capture in the background without telling the page.
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && stopRef.current();
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);
  useEffect(() => () => {
    clearError();
    const s = session.current;
    if (s) {
      session.current = null;
      release(s);
    }
  }, []);

  return { state, mode, engine, supported, start, stop, cancel };
}
