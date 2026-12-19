// Types shared by server and client (no secrets).
import type { UserPreferences } from "./preferences";

export type PublicUser = {
  id: string;
  email: string;
  displayName: string;
  role: "user" | "moderator" | "admin";
  emailVerified: boolean;
  mfaEnabled: boolean;
  locale: string;
  theme: "system" | "dark" | "light";
  memoryEnabled: boolean;
  saveHistory: boolean;
  customInstructions: string;
  defaultModelId: string | null;
  preferences: UserPreferences;
};

export type PublicModel = {
  id: string;
  name: string;
  provider: string;
  providerType: "anthropic" | "openai" | "google" | "openai_compatible";
  kind: "chat" | "image";
  isDefault: boolean;
  vision: boolean;
  reasoning: boolean;
  nativeSearch: boolean;
};

export type Features = {
  registration_open: boolean;
  web_search: boolean;
  image_generation: boolean;
  file_upload: boolean;
  voice: boolean;
  memory: boolean;
};

export type Bootstrap = {
  user: PublicUser;
  features: Features;
  limits: { maxUploadMb: number; maxFilesPerMessage: number };
  search: { external: boolean; mode: string };
  models: PublicModel[];
  usage: { usedToday: number; dailyLimit: number };
  /** Assistant avatar image URL (admin upload or public/assets file); null → built-in SVG emblem. */
  brand: { assistantIcon: string | null };
};

export type FileMeta = {
  id: string;
  filename: string;
  mime: string;
  kind: "document" | "image" | "data" | "generated";
  size_bytes?: number;
  scan_status?: "clean" | "unscanned";
  text_truncated?: boolean;
};

export type Source = { title: string; url: string };

export type ChatMsg = {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string | null;
  attachments: FileMeta[];
  sources: Source[];
  modelLabel?: string | null;
  status: "complete" | "stopped" | "error" | "refused" | "streaming";
  errorCode?: string | null;
  notices?: { code: string; files?: string[] }[];
  persisted: boolean;
};

export type ConversationSummary = { id: string; title: string; archived: boolean; pinned: boolean; updated_at: string };
