import { describe, expect, it } from "vitest";
import { isImageRequest } from "@/lib/image-intent";
import { ACCEPT_ATTR, extensionOf, isAllowedExtension } from "@/lib/upload-rules";
import { statusCode } from "@/lib/client/api";
import { EDITIONS, isEdition } from "@/lib/editions";
import { editionMapSchema, resolveEditions } from "@/lib/server/editions";
import { detectFile } from "@/lib/server/files";
import { AppError } from "@/lib/server/errors";
import type { PublicModel } from "@/lib/types";

describe("image request detection", () => {
  it.each([
    "Generate an image of a red fox in snow",
    "please create a picture of a sunset over Amman",
    "make me a cyberpunk wallpaper",
    "Draw a cat wearing a hat",
    "ارسم قطة على القمر",
    "أنشئ صورة لغروب الشمس فوق البحر",
    "من فضلك صمم شعار لمقهى",
    "Genera una imagen de un dragón",
    "dessine une maison",
    "Erstelle ein Bild von einem Hund",
  ])("routes %s to the image model", (text) => expect(isImageRequest(text)).toBe(true));

  it.each([
    "How do I draw a circle in CSS?",
    "Can you describe this image?",
    "Explain how image generation models work",
    "what does this picture show",
    "هل يمكنك رسم صورة؟",
    "",
    "Write a story where a character makes an image of a dragon",
  ])("keeps %s as a chat message", (text) => expect(isImageRequest(text)).toBe(false));
});

describe("upload rules", () => {
  it("knows allowed extensions and accepts phone photos", () => {
    expect(extensionOf("IMG_1374.PNG")).toBe("png");
    expect(isAllowedExtension("png")).toBe(true);
    expect(isAllowedExtension("heic")).toBe(true);
    expect(isAllowedExtension("exe")).toBe(false);
    expect(ACCEPT_ATTR).toContain("image/heic");
    expect(ACCEPT_ATTR).toContain(".pdf");
  });

  it("rejects HEIC on the server with a specific code", () => {
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(16)]);
    try {
      detectFile(heic, "IMG_0001.HEIC");
      throw new Error("expected rejection");
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe("heic_unsupported");
    }
  });
});

describe("non-JSON error statuses", () => {
  it("maps edge/proxy failures to actionable codes", () => {
    expect(statusCode(502)).toBe("server_unreachable");
    expect(statusCode(503)).toBe("server_unreachable");
    expect(statusCode(504)).toBe("timeout");
    expect(statusCode(408)).toBe("timeout");
    expect(statusCode(413)).toBe("payload_too_large");
    expect(statusCode(429)).toBe("server_busy");
    expect(statusCode(500)).toBe("internal");
  });
});

describe("editions", () => {
  const model = (id: string, kind: "chat" | "image" = "chat"): PublicModel => ({
    id, name: `Model ${id.slice(0, 4)}`, provider: "Google Gemini", providerType: "google", kind, isDefault: false, vision: true, reasoning: false, nativeSearch: false,
  });
  const a = "11111111-1111-4111-8111-111111111111";
  const b = "22222222-2222-4222-8222-222222222222";

  it("lists the five editions in order and validates ids", () => {
    expect(EDITIONS).toEqual(["3.5", "4.5", "5", "6", "6.5"]);
    expect(isEdition("6.5")).toBe(true);
    expect(isEdition("7")).toBe(false);
  });

  it("resolves mapped models honestly and falls back when a model is unavailable", () => {
    const r = resolveEditions({ "3.5": a, "5": b }, [model(a), model(b, "image")]);
    expect(r.find((e) => e.id === "3.5")?.model?.id).toBe(a);
    // Mapped to an image model (or a disabled one): shown as fallback, never as a fake model.
    expect(r.find((e) => e.id === "5")?.model).toBeNull();
    expect(r.find((e) => e.id === "6.5")?.model).toBeNull();
  });

  it("only accepts known editions and model UUIDs", () => {
    expect(editionMapSchema.safeParse({ "3.5": a, "4.5": null }).success).toBe(true);
    expect(editionMapSchema.safeParse({ "9": a }).success).toBe(false);
    expect(editionMapSchema.safeParse({ "3.5": "gpt" }).success).toBe(false);
  });
});
