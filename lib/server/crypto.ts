import "server-only";
import crypto from "node:crypto";
import { env } from "./env";
import { parseEncryptionKey } from "@/lib/encryption-key";

let keyCache: { raw: string; key: Buffer } | null = null;

/** Why the configured ENCRYPTION_KEY cannot be used, or null when it is valid. */
export function encryptionKeyProblem(): string | null {
  try {
    key();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** 32-byte AES-256-GCM key from ENCRYPTION_KEY (formats: lib/encryption-key.ts). */
function key(): Buffer {
  const raw = env().ENCRYPTION_KEY;
  if (keyCache && keyCache.raw === raw) return keyCache.key;
  const parsed = parseEncryptionKey(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.warning) console.warn(JSON.stringify({ ts: new Date().toISOString(), level: "warn", msg: parsed.warning }));
  keyCache = { raw, key: parsed.key };
  return parsed.key;
}

/** Encrypt bytes. Layout: version(1) | iv(12) | tag(16) | ciphertext */
export function encryptBytes(plain: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), ct]);
}

export function decryptBytes(blob: Buffer): Buffer {
  if (blob.length < 29 || blob[0] !== 1) throw new Error("Unsupported ciphertext");
  const iv = blob.subarray(1, 13);
  const tag = blob.subarray(13, 29);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(blob.subarray(29)), decipher.final()]);
}

export function encryptString(plain: string): string {
  return encryptBytes(Buffer.from(plain, "utf8")).toString("base64");
}

export function decryptString(enc: string): string {
  return decryptBytes(Buffer.from(enc, "base64")).toString("utf8");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

// ---- Password hashing: scrypt (memory-hard, no native dependency) ----
const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 64, maxmem: 128 * 1024 * 1024 };

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keylen);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), Number(n), Number(r), Number(p), expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function scrypt(pw: string, salt: Buffer, N: number, r: number, p: number, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    crypto.scrypt(pw.normalize("NFKC"), salt, keylen, { N, r, p, maxmem: SCRYPT.maxmem }, (err, dk) =>
      err ? reject(err) : resolve(dk),
    ),
  );
}

/** Hash used when an account doesn't exist, so login timing doesn't reveal whether it does. */
let dummyHash: Promise<string> | null = null;
export function getDummyHash() {
  dummyHash ??= hashPassword(randomToken(16));
  return dummyHash;
}
