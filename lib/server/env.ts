import "server-only";
import { z } from "zod";

/**
 * Server-side configuration. Every secret is read from environment variables
 * on the server only; nothing here is ever sent to the browser.
 */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  ENCRYPTION_KEY: z.string().min(1),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  REQUIRE_EMAIL_VERIFICATION: z.enum(["true", "false"]).default("true"),
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().default("NEXORA AI <no-reply@localhost>"),
  UPLOAD_DIR: z.string().default("./storage/uploads"),
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().default(3310),
  REQUIRE_FILE_SCAN: z.enum(["true", "false"]).default("false"),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  /** Older name for the Gemini key; GEMINI_API_KEY wins when both are set. */
  GOOGLE_API_KEY: z.string().optional(),
  TAVILY_API_KEY: z.string().optional(),
  BRAVE_SEARCH_API_KEY: z.string().optional(),
  /**
   * Optional dedicated speech-to-text endpoint (OpenAI-compatible `/audio/transcriptions`,
   * full URL). Without it, voice recordings are transcribed by the selected chat model's
   * provider (Gemini audio input, or OpenAI / compatible `/audio/transcriptions`).
   */
  TRANSCRIPTION_API_URL: z.string().url().optional(),
  TRANSCRIPTION_API_KEY: z.string().optional(),
  /** Model name for /audio/transcriptions requests (default whisper-1). */
  TRANSCRIPTION_MODEL: z.string().optional(),
  /**
   * Voice Mode, full-duplex: OpenAI Realtime over WebRTC. Off unless REALTIME_MODEL is set
   * (it is billed per audio minute). The key stays on the server: the browser's SDP offer is
   * exchanged by /api/voice/realtime, and only audio flows directly between browser and provider.
   */
  REALTIME_MODEL: z.string().optional(),
  REALTIME_API_KEY: z.string().optional(),
  REALTIME_API_URL: z.string().url().optional(),
  REALTIME_VOICE: z.string().optional(),
  /** Voice Mode, turn-based: server text-to-speech (OpenAI-compatible /audio/speech, full URL). */
  TTS_API_URL: z.string().url().optional(),
  TTS_API_KEY: z.string().optional(),
  TTS_MODEL: z.string().optional(),
  TTS_VOICE: z.string().optional(),
  /** …or Gemini text-to-speech with the Gemini key (e.g. gemini-2.5-flash-preview-tts). */
  GEMINI_TTS_MODEL: z.string().optional(),
  GEMINI_TTS_VOICE: z.string().optional(),
  ERROR_WEBHOOK_URL: z.string().url().optional(),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(
    Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, v === "" ? undefined : v])),
  );
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid server configuration: ${issues}. See SETUP.md.`);
  }
  cached = parsed.data;
  return cached;
}

/** Test helper: forget cached env so tests can change process.env. */
export function resetEnvCache() {
  cached = null;
}

export const isProd = () => env().NODE_ENV === "production";
export const smtpConfigured = () => Boolean(env().SMTP_URL);
