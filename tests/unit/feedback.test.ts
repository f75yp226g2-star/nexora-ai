import { describe, expect, it } from "vitest";
import { feedbackSchema, sanitizeDiagnostics, scrub } from "@/lib/feedback";
import { recentClientErrors, recordClientError } from "@/lib/client/recent-errors";

const diag = {
  route: "/chat/abc?token=secret#x",
  viewport: { width: 390, height: 844, dpr: 3 },
  userAgent: "Mozilla/5.0 (iPhone) Safari",
  recentErrors: [{ message: "Failed for jane@example.com with key AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", at: "2026-12-20T00:00:00Z" }],
};

describe("feedback", () => {
  it("accepts a valid report and rejects bad category / empty comment / unknown tags", () => {
    expect(feedbackSchema.safeParse({ category: "bug", comment: "Broken", tags: ["rtl_ltr"], diagnostics: diag }).success).toBe(true);
    expect(feedbackSchema.safeParse({ category: "other", comment: "x" }).success).toBe(false);
    expect(feedbackSchema.safeParse({ category: "ux", comment: "   " }).success).toBe(false);
    expect(feedbackSchema.safeParse({ category: "ux", comment: "x", tags: ["nope"] }).success).toBe(false);
    expect(feedbackSchema.safeParse({ category: "ux", comment: "x".repeat(4001) }).success).toBe(false);
  });

  it("caps diagnostics errors and strips query strings, e-mails and token-like strings", () => {
    const many = { ...diag, recentErrors: Array.from({ length: 11 }, () => diag.recentErrors[0]) };
    expect(feedbackSchema.safeParse({ category: "bug", comment: "x", diagnostics: many }).success).toBe(false);
    const parsed = feedbackSchema.parse({ category: "bug", comment: "x", diagnostics: diag });
    const s = sanitizeDiagnostics(parsed.diagnostics!);
    expect(s.route).toBe("/chat/abc");
    expect(s.recentErrors[0].message).not.toContain("jane@example.com");
    expect(s.recentErrors[0].message).toContain("[redacted]");
    expect(scrub("mail me at a.b@c.io")).toBe("mail me at [email]");
  });

  it("keeps only the last 10 client errors in memory", () => {
    for (let i = 0; i < 15; i++) recordClientError(new Error(`boom ${i}`));
    const list = recentClientErrors();
    expect(list).toHaveLength(10);
    expect(list.at(-1)!.message).toBe("Error: boom 14");
  });
});
