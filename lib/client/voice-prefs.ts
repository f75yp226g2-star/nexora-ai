import type { VoiceLang } from "./voice-session";

/** Where Voice Mode keeps its language and per-language voice on this device (also edited in Settings → Voice). */
export const VOICE_LANG_KEY = "nexora_voice_lang";
export const voiceKey = (lang: VoiceLang) => `nexora_voice_${lang}`;
