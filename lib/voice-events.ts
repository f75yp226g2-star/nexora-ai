import type { ChatEvent } from "@/lib/server/chat-turn";

export type { ChatEvent };

/** NDJSON events of POST /api/voice/turn. */
export type VoiceEvent =
  | ChatEvent
  | { t: "transcript"; text: string }
  | { t: "voice"; tts: "server" | "browser" }
  /** Server speech for sentence `seq` (base64), in order. */
  | { t: "audio"; seq: number; mime: string; data: string }
  /** Browser speech: the client speaks this sentence itself. */
  | { t: "say"; seq: number; text: string }
  | { t: "tts_error"; code: string };
