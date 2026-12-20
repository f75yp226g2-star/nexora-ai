import { describe, expect, it } from "vitest";
import { AVATAR_COLORS, avatarColor, avatarInitial, avatarInitials, detectAvatar } from "@/lib/avatar";
import { Vad, VAD_DEFAULTS } from "@/lib/client/voice-session";
import { pcmToWav, SentenceSplitter, speakableText } from "@/lib/voice-text";
import { buildSystemPrompt, voiceRules } from "@/lib/server/ai/context";

describe("avatar initials (account button)", () => {
  it("takes the first letters of the first two words", () => {
    expect(avatarInitials("yasmin ali")).toBe("YA");
    expect(avatarInitials("  Zara  e2e tester")).toBe("ZE");
    expect(avatarInitials("Yasmin")).toBe("Y");
    expect(avatarInitials("", "zed@example.com")).toBe("Z");
  });
  it("keeps Arabic initials apart instead of joining them into a word", () => {
    expect(avatarInitials("ياسر علي", "", "ar")).toBe("ي\u200Cع");
  });
});

describe("avatar initial", () => {
  it("takes the first letter of the registered name, uppercased", () => {
    expect(avatarInitial("sara ahmed")).toBe("S");
    expect(avatarInitial("  ómar")).toBe("Ó");
  });
  it("handles Arabic, CJK and emoji as whole graphemes", () => {
    expect(avatarInitial("محمد", "", "ar")).toBe("م");
    expect(avatarInitial("山田太郎", "", "ja")).toBe("山");
    expect(avatarInitial("👩‍💻 dev")).toBe("👩‍💻");
  });
  it("skips leading punctuation and falls back to the e-mail, then '?'", () => {
    expect(avatarInitial("  @_lina")).toBe("L");
    expect(avatarInitial("", "zed@example.com")).toBe("Z");
    expect(avatarInitial("", "")).toBe("?");
  });
  it("gives each user a stable colour from the palette", () => {
    const c = avatarColor("user-1");
    expect(AVATAR_COLORS).toContain(c);
    expect(avatarColor("user-1")).toBe(c);
    expect(new Set(Array.from({ length: 50 }, (_, i) => avatarColor(`u${i}`))).size).toBeGreaterThan(5);
  });
});

describe("avatar upload type check", () => {
  it("accepts PNG, JPEG and WebP by magic bytes only", () => {
    expect(detectAvatar(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(detectAvatar(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectAvatar(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
  });
  it("rejects SVG, GIF and HTML", () => {
    expect(detectAvatar(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(detectAvatar(new TextEncoder().encode("GIF89a"))).toBeNull();
    expect(detectAvatar(new TextEncoder().encode("<!doctype html>"))).toBeNull();
    expect(detectAvatar(new Uint8Array())).toBeNull();
  });
});

describe("voice activity detection", () => {
  const feed = (vad: Vad, level: number, from: number, to: number, barge = false) => {
    const events: [number, string][] = [];
    for (let t = from; t < to; t += 30) {
      const e = vad.update(level, t, barge);
      if (e) events.push([t, e]);
    }
    return events;
  };
  it("detects speech start after the onset time and end after the silence time", () => {
    const vad = new Vad();
    expect(feed(vad, 0.003, 0, 1000)).toEqual([]);
    const start = feed(vad, 0.08, 1000, 1500);
    expect(start).toHaveLength(1);
    expect(start[0][1]).toBe("start");
    expect(start[0][0] - 1000).toBeGreaterThanOrEqual(VAD_DEFAULTS.onsetMs);
    expect(feed(vad, 0.08, 1500, 3000)).toEqual([]); // still talking
    const end = feed(vad, 0.002, 3000, 4500);
    expect(end).toHaveLength(1);
    expect(end[0][1]).toBe("end");
    expect(end[0][0] - 3000).toBeGreaterThanOrEqual(VAD_DEFAULTS.silenceMs);
  });
  it("ignores short clicks and brief pauses between words", () => {
    const vad = new Vad();
    feed(vad, 0.003, 0, 600);
    expect(feed(vad, 0.1, 600, 660)).toEqual([]); // 60 ms click
    feed(vad, 0.003, 660, 1000);
    expect(feed(vad, 0.08, 1000, 1400).map((e) => e[1])).toEqual(["start"]);
    expect(feed(vad, 0.003, 1400, 1700)).toEqual([]); // 300 ms pause, not the end
    expect(feed(vad, 0.08, 1700, 2000)).toEqual([]);
  });
  it("adapts to a noisy room instead of treating hum as speech", () => {
    const vad = new Vad();
    expect(feed(vad, 0.02, 0, 5000)).toEqual([]); // fan noise above the absolute floor
    expect(vad.threshold()).toBeGreaterThan(0.02);
    expect(feed(vad, 0.2, 5000, 5400).map((e) => e[1])).toEqual(["start"]);
  });
  it("requires louder, longer speech to barge in over the assistant (echo safety)", () => {
    const vad = new Vad();
    feed(vad, 0.003, 0, 1000);
    const th = vad.threshold();
    expect(vad.threshold(true)).toBeCloseTo(th * VAD_DEFAULTS.bargeFactor);
    expect(feed(vad, th * 1.2, 1000, 2000, true)).toEqual([]); // speaker echo level: no barge-in
    expect(feed(vad, th * 3, 2000, 2400, true)[0]?.[1]).toBe("start");
  });
});

describe("spoken reply streaming", () => {
  it("releases the first sentence immediately, then natural-length chunks", () => {
    const s = new SentenceSplitter();
    expect(s.push("Hi")).toEqual([]);
    expect(s.push(" there! How are")).toEqual(["Hi there!"]);
    expect(s.push(" you? Fine.")).toEqual([]); // too short to send alone
    const out = s.push(" I hope the weather is nice where you live today. And");
    expect(out.join(" ")).toContain("How are you? Fine. I hope the weather");
    expect(s.flush()).toEqual(["And"]);
  });
  it("splits Arabic sentences and strips Markdown before speaking", () => {
    const s = new SentenceSplitter();
    expect(s.push("**مرحبًا**؟ كيف")).toEqual(["مرحبًا؟"]);
    expect(speakableText("See [docs](https://x.y) and `code` 🚀")).not.toMatch(/https|`|\*|🚀/);
  });
  it("breaks a very long unpunctuated sentence so audio can start", () => {
    const s = new SentenceSplitter(40, 100);
    const out = s.push("word ".repeat(60));
    expect(out.length).toBeGreaterThan(0);
    expect(out[0].length).toBeLessThanOrEqual(100);
  });
  it("wraps raw PCM in a valid WAV header", () => {
    const wav = pcmToWav(new Uint8Array(480), 24000, 1);
    const v = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe("RIFF");
    expect(new TextDecoder().decode(wav.slice(8, 12))).toBe("WAVE");
    expect(v.getUint32(24, true)).toBe(24000);
    expect(v.getUint32(40, true)).toBe(480);
    expect(wav.length).toBe(524);
  });
});

describe("voice system instructions", () => {
  it("are short, spoken-style and language-specific", () => {
    expect(voiceRules("ar")).toMatch(/Arabic/);
    expect(voiceRules("en")).toMatch(/English/);
    expect(voiceRules("en")).toMatch(/no Markdown/);
  });
  it("replace the formatting rules only when voice is set", () => {
    const base = { locale: "en" as const, displayName: "Sam", customInstructions: "", memories: [] as string[], now: new Date() };
    const plain = buildSystemPrompt(base);
    const spoken = buildSystemPrompt({ ...base, voice: "ar" });
    expect(plain).not.toMatch(/Voice mode/);
    expect(spoken).toMatch(/Voice mode/);
  });
});

describe("AI voice choice", () => {
  it("picks a free Flash TTS model from the key's model list, never Pro", async () => {
    const { pickGeminiTtsModel } = await import("@/lib/voice-text");
    expect(pickGeminiTtsModel(["gemini-3.5-flash-lite", "gemini-2.5-pro-preview-tts", "gemini-2.5-flash-preview-tts"])).toBe("gemini-2.5-flash-preview-tts");
    expect(pickGeminiTtsModel(["gemini-2.5-flash-preview-tts", "gemini-3-flash-tts"])).toBe("gemini-3-flash-tts");
    expect(pickGeminiTtsModel(["gemini-2.5-pro-preview-tts", "gemini-3.5-flash-lite"])).toBeNull();
  });
  it("prefers a natural device voice for the chosen language and honours the user's pick", async () => {
    const { bestDeviceVoice } = await import("@/lib/client/voice-session");
    const v = (name: string, lang: string) => ({ name, lang, localService: true });
    const list = [v("Albert", "en-US"), v("Samantha (Enhanced)", "en-US"), v("Google UK English Female", "en-GB"), v("Maged", "ar-SA"), v("Microsoft Hamed Online (Natural)", "ar-SA")];
    expect(bestDeviceVoice(list, "en", null)?.name).toBe("Samantha (Enhanced)");
    expect(bestDeviceVoice([v("Albert", "en-US"), v("Google US English", "en-US")], "en", null)?.name).toBe("Google US English");
    expect(bestDeviceVoice(list, "ar", null)?.name).toBe("Microsoft Hamed Online (Natural)");
    expect(bestDeviceVoice(list, "en", "Albert")?.name).toBe("Albert");
    expect(bestDeviceVoice([v("Thomas", "fr-FR")], "ar", null)).toBeNull();
  });
});
