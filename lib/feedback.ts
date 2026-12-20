import { z } from "zod";

/** Categories and quick tags of the in-app Feedback / Report issue sheet (shared by client and server). */
export const FEEDBACK_CATEGORIES = ["bug", "ux", "response", "feature"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export const FEEDBACK_TAGS = ["rtl_ltr", "mobile_safari", "streaming"] as const;
export type FeedbackTag = (typeof FEEDBACK_TAGS)[number];

const clip = (n: number) => z.string().trim().max(n);

export const diagnosticsSchema = z.object({
  route: clip(300),
  conversationId: z.string().uuid().nullable().optional(),
  messageId: z.string().uuid().nullable().optional(),
  viewport: z.object({ width: z.number().int().min(0).max(20000), height: z.number().int().min(0).max(20000), dpr: z.number().min(0).max(10) }),
  userAgent: clip(500),
  locale: clip(20).optional(),
  dir: z.enum(["ltr", "rtl"]).optional(),
  online: z.boolean().optional(),
  recentErrors: z.array(z.object({ message: clip(500), at: clip(40) })).max(10).default([]),
});
export type Diagnostics = z.infer<typeof diagnosticsSchema>;

export const feedbackSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  comment: z.string().trim().min(1).max(4000),
  tags: z.array(z.enum(FEEDBACK_TAGS)).max(FEEDBACK_TAGS.length).default([]),
  messageId: z.string().uuid().nullable().optional(),
  conversationId: z.string().uuid().nullable().optional(),
  diagnostics: diagnosticsSchema.nullable().optional(),
});

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const TOKENISH = /\b[A-Za-z0-9_-]{32,}\b/g;

/** Strip what diagnostics must never carry: e-mail addresses and long token-like strings. */
export function scrub(text: string): string {
  return text.replace(EMAIL, "[email]").replace(TOKENISH, "[redacted]");
}

export function sanitizeDiagnostics(d: Diagnostics): Diagnostics {
  return {
    ...d,
    route: scrub(d.route.split(/[?#]/)[0]),
    userAgent: d.userAgent,
    recentErrors: d.recentErrors.map((e) => ({ message: scrub(e.message), at: e.at })),
  };
}
