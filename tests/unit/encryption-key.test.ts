import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseEncryptionKey } from "@/lib/encryption-key";

const bytes = crypto.randomBytes(32);
const hex = bytes.toString("hex");
const b64 = bytes.toString("base64");

describe("ENCRYPTION_KEY parsing", () => {
  it("accepts the documented formats unchanged", () => {
    expect(parseEncryptionKey(hex)).toMatchObject({ ok: true, format: "hex", key: bytes });
    expect(parseEncryptionKey(b64)).toMatchObject({ ok: true, format: "base64", key: bytes });
    expect(parseEncryptionKey(`  ${b64}\n`)).toMatchObject({ ok: true, key: bytes });
  });
  it("keeps every key that worked before decoding to the same bytes (existing data stays readable)", () => {
    // The old rule: trim, 64 hex → hex, else Buffer.from(base64) must be 32 bytes.
    for (const v of [hex, b64, `"${b64}"`, b64.replace(/=$/, ""), bytes.toString("base64url")]) {
      const old = /^[0-9a-fA-F]{64}$/.test(v) ? Buffer.from(v, "hex") : Buffer.from(v, "base64");
      if (old.length !== 32) continue;
      const r = parseEncryptionKey(v);
      expect(r.ok && r.key.equals(old)).toBe(true);
    }
  });
  it("repairs copy/paste damage: quotes, prefixes, line breaks, base64url", () => {
    for (const v of [`'${hex}'`, `"${hex}"`, `hex:${hex}`, `base64:${b64}`, `${b64.slice(0, 20)}\n${b64.slice(20)}`, bytes.toString("base64url"), `"base64:${b64}"`]) {
      const r = parseEncryptionKey(v);
      expect(r.ok, v).toBe(true);
      expect(r.ok && r.key.equals(bytes), v).toBe(true);
    }
  });
  it("derives a stable key from a long passphrase, with a warning", () => {
    const pass = "correct horse battery staple, very long phrase!";
    const a = parseEncryptionKey(pass);
    const b = parseEncryptionKey(pass);
    expect(a).toMatchObject({ ok: true, format: "derived" });
    expect(a.ok && a.warning).toMatch(/derived/);
    expect(a.ok && b.ok && a.key.equals(b.key) && a.key.length === 32).toBe(true);
  });
  it("rejects short or empty values and says exactly why, without echoing the value", () => {
    const short = crypto.randomBytes(16).toString("hex"); // `openssl rand -hex 16`: 32 chars → derived (long enough)
    expect(parseEncryptionKey(short).ok).toBe(true);
    const cases: [string | undefined, RegExp][] = [
      [undefined, /is empty/],
      ["", /is empty/],
      [crypto.randomBytes(8).toString("hex"), /16 hex characters \(8 bytes/],
      [crypto.randomBytes(16).toString("base64"), /decodes to 16 bytes/],
      ["my-secret", /9 characters that are neither hex nor base64/],
    ];
    for (const [v, msg] of cases) {
      const r = parseEncryptionKey(v);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error).toMatch(msg);
        expect(r.error).toMatch(/openssl rand -base64 32/);
        if (v) expect(r.error).not.toContain(v);
      }
    }
  });
});
