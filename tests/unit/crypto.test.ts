import { describe, expect, it } from "vitest";
import { decryptBytes, decryptString, encryptBytes, encryptString, hashPassword, randomToken, safeEqual, sha256, verifyPassword } from "@/lib/server/crypto";
import { base32Decode, base32Encode, generateSecret, hotp, verifyTotp } from "@/lib/server/totp";

describe("encryption at rest (AES-256-GCM)", () => {
  it("round-trips strings and bytes", () => {
    expect(decryptString(encryptString("sk-secret-ключ-🔑"))).toBe("sk-secret-ключ-🔑");
    const buf = Buffer.from([0, 1, 2, 255]);
    expect(decryptBytes(encryptBytes(buf)).equals(buf)).toBe(true);
  });
  it("uses a fresh IV each time", () => {
    expect(encryptString("same")).not.toBe(encryptString("same"));
  });
  it("detects tampering", () => {
    const blob = encryptBytes(Buffer.from("hello world"));
    blob[blob.length - 1] ^= 1;
    expect(() => decryptBytes(blob)).toThrow();
  });
});

describe("passwords", () => {
  it("verifies the right password only", async () => {
    const h = await hashPassword("correct horse 1");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse 1", h)).toBe(true);
    expect(await verifyPassword("correct horse 2", h)).toBe(false);
  });
  it("salts hashes", async () => {
    expect(await hashPassword("same-pass-1")).not.toBe(await hashPassword("same-pass-1"));
  });
});

describe("tokens", () => {
  it("random tokens are unique and url-safe", () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(randomToken()).not.toBe(a);
  });
  it("sha256 and constant-time compare", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("TOTP (RFC 6238)", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  it("base32 round-trips", () => {
    expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode(secret).toString()).toBe("12345678901234567890");
  });
  it("matches the RFC test vector (6-digit truncation)", () => {
    expect(hotp(secret, 1)).toBe("287082"); // T=59s → counter 1 → 94287082
    expect(verifyTotp(secret, "287082", 59_000)).toBe(true);
    expect(verifyTotp(secret, "287083", 59_000)).toBe(false);
  });
  it("accepts ±1 step drift only", () => {
    const s = generateSecret();
    const now = 1_700_000_000_000;
    const code = hotp(s, Math.floor(now / 30_000));
    expect(verifyTotp(s, code, now + 30_000)).toBe(true);
    expect(verifyTotp(s, code, now + 95_000)).toBe(false);
  });
});
