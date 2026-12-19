import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { dictionaries } from "@/lib/i18n";
import { detectScriptLocale, dirOf, LOCALES, negotiateLocale } from "@/lib/i18n/config";

const en = dictionaries.en;
const keys = Object.keys(en) as (keyof typeof en)[];
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

// Strings that are legitimately identical across languages (brand names, symbols).
const SAME_OK = new Set(["app.name", "app.tagline"]);

describe("translations", () => {
  for (const loc of LOCALES) {
    describe(loc, () => {
      const d = dictionaries[loc];
      it("has every key, non-empty", () => {
        for (const k of keys) expect(d[k], `${loc}:${k}`).toBeTruthy();
      });
      it("keeps the same {placeholders} as English", () => {
        for (const k of keys) expect(placeholders(d[k]), `${loc}:${k}`).toEqual(placeholders(en[k]));
      });
      if (loc !== "en") {
        it("is actually translated (not an English stub)", () => {
          const src = fs.readFileSync(path.join(process.cwd(), "lib/i18n/locales", `${loc}.ts`), "utf8");
          expect(src).not.toContain("TEMP STUB");
          const same = keys.filter((k) => !SAME_OK.has(k) && d[k] === en[k] && /[a-z]{3}/i.test(en[k]));
          // A few technical strings (e.g. "OK", "2FA", "API") may coincide; whole sections must not.
          expect(same.length / keys.length, `${loc} untranslated: ${same.slice(0, 15).join(", ")}`).toBeLessThan(0.05);
        });
      }
    });
  }
});

describe("locale negotiation", () => {
  it("picks the best supported language from Accept-Language", () => {
    expect(negotiateLocale("ar-EG,ar;q=0.9,en;q=0.8")).toBe("ar");
    expect(negotiateLocale("de-CH;q=0.5, fr;q=0.9")).toBe("fr");
    expect(negotiateLocale("xx-YY")).toBe("en");
    expect(negotiateLocale(null)).toBe("en");
  });
  it("marks RTL languages", () => {
    expect(dirOf("ar")).toBe("rtl");
    expect(dirOf("he")).toBe("rtl");
    expect(dirOf("fa")).toBe("rtl");
    expect(dirOf("en")).toBe("ltr");
  });
  it("detects language from script", () => {
    expect(detectScriptLocale("مرحبا كيف حالك")).toBe("ar");
    expect(detectScriptLocale("سلام، چطور هستی؟ گفتگو")).toBe("fa");
    expect(detectScriptLocale("שלום מה שלומך")).toBe("he");
    expect(detectScriptLocale("こんにちは、元気ですか")).toBe("ja");
    expect(detectScriptLocale("你好，你好吗")).toBe("zh");
    expect(detectScriptLocale("안녕하세요")).toBe("ko");
    expect(detectScriptLocale("Привет, как дела")).toBe("ru");
    expect(detectScriptLocale("नमस्ते आप कैसे हैं")).toBe("hi");
    expect(detectScriptLocale("hello there")).toBeNull();
  });
});
