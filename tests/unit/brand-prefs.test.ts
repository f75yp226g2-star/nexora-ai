import { describe, expect, it } from "vitest";
import { validateIcon } from "@/lib/server/brand";
import { BRAND, buildSystemPrompt } from "@/lib/server/ai/context";
import { DEFAULT_PREFERENCES, normalizePreferences, preferencesPatchSchema } from "@/lib/preferences";

const svg = (inner: string, attrs = "") => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"${attrs}>${inner}</svg>`);

describe("assistant icon validation", () => {
  it("accepts a plain SVG and real PNG/JPEG/WebP files", () => {
    expect(() => validateIcon("image/svg+xml", svg('<defs><linearGradient id="g"/></defs><path d="M0 0h24v24H0z" fill="url(#g)"/>'))).not.toThrow();
    expect(() => validateIcon("image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).not.toThrow();
    expect(() => validateIcon("image/jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).not.toThrow();
    expect(() => validateIcon("image/webp", Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]))).not.toThrow();
  });

  it.each([
    ["script element", svg("<script>alert(1)</script>")],
    ["event handler", svg("<path d='M0 0'/>", ' onload="alert(1)"')],
    ["javascript: URL", svg('<a href="javascript:alert(1)"><path d="M0 0"/></a>')],
    ["external reference", svg('<image href="https://evil.example/x.png"/>')],
    ["xlink external reference", svg('<use xlink:href="http://evil.example/a.svg#x"/>')],
    ["foreignObject HTML", svg("<foreignObject><div>hi</div></foreignObject>")],
    ["entity declaration", Buffer.from('<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ["not an SVG at all", Buffer.from("<html><body>hi</body></html>")],
  ])("rejects an SVG with %s", (_name, buf) => {
    expect(() => validateIcon("image/svg+xml", buf)).toThrow(/brand_icon_invalid/);
  });

  it("rejects a file whose bytes don't match its type, and files over 256 KB", () => {
    expect(() => validateIcon("image/png", Buffer.from("<svg></svg>"))).toThrow(/brand_icon_invalid/);
    expect(() => validateIcon("image/svg+xml", Buffer.concat([svg(""), Buffer.alloc(256 * 1024)]))).toThrow(/brand_icon_invalid/);
  });
});

describe("user preferences", () => {
  it("fills defaults and drops invalid stored values", () => {
    expect(normalizePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences({ fontSize: "lg", density: "tiny", tone: "concise", extra: 1 })).toEqual({ ...DEFAULT_PREFERENCES, fontSize: "lg", tone: "concise" });
  });
  it("accepts partial updates and rejects unknown keys or values", () => {
    expect(preferencesPatchSchema.safeParse({ enterToSend: false }).success).toBe(true);
    expect(preferencesPatchSchema.safeParse({ admin: true }).success).toBe(false);
    expect(preferencesPatchSchema.safeParse({ tone: "rude" }).success).toBe(false);
  });
});

describe("system prompt identity and tone", () => {
  const base = { locale: "en" as const, displayName: "", customInstructions: "", memories: [], now: new Date("2026-12-19T00:00:00Z") };
  it("names the platform and its creator in Latin and Arabic script", () => {
    const p = buildSystemPrompt(base);
    expect(p).toContain("You are NEXORA AI");
    expect(p).toContain(BRAND.creator);
    expect(p).toContain("Yazan Mohammad Abu Raad");
    expect(p).toContain("يزن محمد أبو رعد");
  });
  it("adds the chosen tone only when it is not the default", () => {
    expect(buildSystemPrompt({ ...base, tone: "default" })).not.toMatch(/Response style chosen/);
    expect(buildSystemPrompt({ ...base, tone: "concise" })).toMatch(/Response style chosen by the user: concise/);
    // The security rules still come before user-controlled preferences.
    const p = buildSystemPrompt({ ...base, tone: "friendly", customInstructions: "x" });
    expect(p.indexOf("Security rules")).toBeLessThan(p.indexOf("Response style"));
  });
});
