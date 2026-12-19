/**
 * Reads ENCRYPTION_KEY, the AES-256-GCM key for data at rest (uploads, provider keys, 2FA
 * secrets, profile pictures). Pure: shared by the server, the startup check and the tests.
 *
 * Accepted, in this order:
 *  1. 64 hex characters (`openssl rand -hex 32`)
 *  2. base64 of 32 bytes (`openssl rand -base64 32`), the original rule, unchanged, so every key
 *     that worked before decodes to the same bytes and existing data stays readable
 *  3. the same with copy/paste damage removed: surrounding quotes, a `base64:` / `hex:` prefix,
 *     line breaks or spaces inside, base64url (`-` `_`) instead of `+` `/`
 *  4. any other value of at least 32 characters, e.g. a long password-manager string: a key is
 *     derived from it with HKDF-SHA-256 (works, but a generated key is recommended)
 * Anything else is rejected with a reason that says what was found, never the value itself.
 */
import crypto from "node:crypto";

export const KEY_HELP = "Set ENCRYPTION_KEY to the output of `openssl rand -base64 32` (44 characters ending in \"=\") or `openssl rand -hex 32` (64 characters), or remove the variable and let the server keep a generated key in its volume.";
export const MIN_PASSPHRASE_CHARS = 32;

export type ParsedKey =
  | { ok: true; key: Buffer; format: "hex" | "base64" | "cleaned" | "derived"; warning?: string }
  | { ok: false; error: string };

const HEX64 = /^[0-9a-fA-F]{64}$/;

function strictBase64(v: string): Buffer | null {
  if (!/^[A-Za-z0-9+/\-_]+={0,2}$/.test(v)) return null;
  const std = v.replace(/-/g, "+").replace(/_/g, "/");
  const buf = Buffer.from(std, "base64");
  // Round-trip, so random text that merely uses base64 letters isn't taken as a key.
  return buf.toString("base64").replace(/=+$/, "") === std.replace(/=+$/, "") ? buf : null;
}

export function parseEncryptionKey(input: string | undefined | null): ParsedKey {
  const raw = (input ?? "").trim();
  if (!raw) return { ok: false, error: `ENCRYPTION_KEY is empty. ${KEY_HELP}` };

  // 1–2: the original rules.
  if (HEX64.test(raw)) return { ok: true, key: Buffer.from(raw, "hex"), format: "hex" };
  const legacy = Buffer.from(raw, "base64");
  if (legacy.length === 32) return { ok: true, key: legacy, format: "base64" };

  // 3: undo common copy/paste damage.
  let v = raw;
  for (let i = 0; i < 2; i++) v = v.replace(/^(["'`])([\s\S]*)\1$/, "$2").trim();
  const prefix = /^(base64|hex):/i.exec(v)?.[1]?.toLowerCase();
  if (prefix) v = v.slice(prefix.length + 1);
  v = v.replace(/\s+/g, "");
  if (HEX64.test(v)) return { ok: true, key: Buffer.from(v, "hex"), format: "cleaned" };
  const b64 = prefix === "hex" ? null : strictBase64(v);
  if (b64?.length === 32) return { ok: true, key: b64, format: "cleaned" };

  // 4: a long passphrase.
  if (v.length >= MIN_PASSPHRASE_CHARS) {
    const key = Buffer.from(crypto.hkdfSync("sha256", Buffer.from(v, "utf8"), "nexora/encryption-key/v1", "aes-256-gcm", 32));
    return {
      ok: true, key, format: "derived",
      warning: `ENCRYPTION_KEY is not a 32-byte hex/base64 key (${v.length} characters), so a key was derived from it. That works, but keep the value unchanged forever (changing it makes stored files unreadable). A generated key is stronger: ${KEY_HELP}`,
    };
  }

  // Rejected: say exactly what is wrong.
  let found: string;
  if (/^[0-9a-fA-F]+$/.test(v)) found = `${v.length} hex characters (${Math.floor(v.length / 2)} bytes; 64 hex characters = 32 bytes are needed)`;
  else if (b64) found = `base64 that decodes to ${b64.length} bytes (32 are needed)`;
  else found = `${v.length} characters that are neither hex nor base64`;
  return { ok: false, error: `ENCRYPTION_KEY is unusable: it is ${found}. ${KEY_HELP}` };
}
