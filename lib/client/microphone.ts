"use client";

/*
 * Microphone input: Web Speech API when the browser has it (secure contexts only), otherwise
 * MediaRecorder + server transcription (/api/transcribe). The pure helpers here are unit-tested;
 * the React state machine lives in components/chat/use-microphone.ts.
 */

export type MicState = "idle" | "listening" | "processing" | "error";
export type MicMode = "dictate" | "voice";
export type MicEngine = "speech" | "recorder";

/** How long the red error state stays before the button returns to idle. */
export const MIC_ERROR_MS = 1800;
/** If speech recognition never reports that it started, treat it as stuck (iOS WebViews). */
export const SPEECH_START_TIMEOUT_MS = 12_000;
/** After stop(), engines must report the end within this time or the session is closed anyway. */
export const STOP_GRACE_MS = 1500;
/** Voice mode with the recorder: stop after this much silence once speech was heard… */
export const VAD_SILENCE_MS = 1400;
/** …or when nothing is said at all. */
export const VAD_NO_SPEECH_MS = 8000;

type Win = Record<string, unknown> & { isSecureContext?: boolean; MediaRecorder?: unknown; navigator?: Navigator };

export type MicSupport = { speech: boolean; recorder: boolean; secure: boolean };

export function micSupport(w: Win | undefined = typeof window === "undefined" ? undefined : (window as unknown as Win)): MicSupport {
  if (!w) return { speech: false, recorder: false, secure: false };
  // Both APIs exist only in secure contexts (https:// or localhost); http:// pages get neither.
  const secure = w.isSecureContext !== false;
  const speech = secure && Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  const md = w.navigator?.mediaDevices;
  const recorder = secure && typeof w.MediaRecorder === "function" && typeof md?.getUserMedia === "function";
  return { speech, recorder, secure };
}

/** Engine for a new session: Web Speech first, MediaRecorder as the fallback. */
export function pickEngine(s: MicSupport, speechBroken = false): MicEngine | null {
  if (s.speech && !speechBroken) return "speech";
  if (s.recorder) return "recorder";
  return null;
}

/** Why the microphone can't be used at all in this browser. */
export function unsupportedCode(s: MicSupport): string {
  return s.secure ? "voice_unsupported" : "mic_insecure";
}

/** Web Speech API `error` values → translated error codes (null = ended on purpose). */
export function speechErrorCode(error: string): string | null {
  switch (error) {
    case "not-allowed":
      return "mic_denied";
    case "service-not-allowed":
      // iOS: Siri & Dictation are off, or the WebView forbids the speech service.
      return "voice_service_off";
    case "audio-capture":
      return "mic_unavailable";
    case "no-speech":
      return "voice_no_speech";
    case "network":
      return "voice_network";
    case "language-not-supported":
      return "voice_language";
    case "aborted":
      return null;
    default:
      return "voice_failed";
  }
}

/** getUserMedia / MediaRecorder failures (DOMException names) → translated error codes. */
export function mediaErrorCode(e: unknown): string {
  const name = (e as { name?: string })?.name ?? "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "mic_denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "mic_unavailable";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "mic_busy";
    case "NotSupportedError":
      return "voice_unsupported";
    default:
      return "voice_failed";
  }
}

/** Root-mean-square level of a time-domain sample buffer (0…1). */
export function rms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, samples.length));
}
