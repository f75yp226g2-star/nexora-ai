import type { ChatEvent } from "@/lib/server/chat-turn";

export type { ChatEvent };

/** NDJSON events of POST /api/voice/turn. */
export type VoiceEvent =
  | ChatEvent
  | { t: "transcript"; text: string }
  | { t: "voice"; tts: "server" | "browser" }
  /** Server speech for sentence `seq` (base64), in order; `text` lets the client fall back to its own voice. */
  | { t: "audio"; seq: number; mime: string; data: string; text: string }
  /** The AI voice is being generated (Gemini reads the whole reply at once: this can take seconds). */
  | { t: "speech"; status: "preparing" }
  /** Browser speech: the client speaks this sentence itself. */
  | { t: "say"; seq: number; text: string }
  /** Server speech failed; `ref` finds the exact provider error in the logs / Admin → Errors. */
  | { t: "tts_error"; code: string; ref?: string };
