import "server-only";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import Papa from "papaparse";
import { env } from "./env";
import { AppError } from "./errors";
import { decryptBytes, encryptBytes, encryptionKeyProblem } from "./crypto";
import { captureError } from "./log";
import { IMAGE_MAX_BYTES, TEXT_EXTENSIONS } from "../upload-rules";

export { IMAGE_MAX_BYTES }; // provider limit for inline images
export const MAX_STORED_TEXT = 400_000;

const TEXT_EXT = new Set<string>(TEXT_EXTENSIONS);

export type Detected = { kind: "document" | "image" | "data"; mime: string; ext: string };

function ext(filename: string) {
  return (filename.split(".").pop() ?? "").toLowerCase();
}

/**
 * Identify a file by its content (magic bytes), not by the browser-supplied type.
 * Anything not positively identified is rejected. SVG and HTML are never served
 * as active content (HTML is treated as plain text only).
 */
export function detectFile(buf: Buffer, filename: string): Detected {
  const e = ext(filename);
  const starts = (sig: number[], offset = 0) => sig.every((b, i) => buf[offset + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: "image", mime: "image/png", ext: "png" };
  if (starts([0xff, 0xd8, 0xff])) return { kind: "image", mime: "image/jpeg", ext: "jpg" };
  if (starts([0x47, 0x49, 0x46, 0x38])) return { kind: "image", mime: "image/gif", ext: "gif" };
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return { kind: "image", mime: "image/webp", ext: "webp" };
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return { kind: "document", mime: "application/pdf", ext: "pdf" };
  if (starts([0x50, 0x4b, 0x03, 0x04]) && e === "docx" && buf.includes(Buffer.from("word/"))) {
    return { kind: "document", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx" };
  }
  // HEIC/HEIF (iPhone camera format): ISO-BMFF "ftyp" box with a HEIF brand.
  if (starts([0x66, 0x74, 0x79, 0x70], 4) && /^(heic|heix|hevc|heim|heis|mif1|msf1|avif)$/.test(buf.subarray(8, 12).toString("latin1"))) {
    throw new AppError("heic_unsupported", 415);
  }
  if (TEXT_EXT.has(e) && isUtf8Text(buf)) {
    if (e === "csv" || e === "tsv") return { kind: "data", mime: "text/csv", ext: e };
    return { kind: "document", mime: "text/plain", ext: e };
  }
  throw new AppError("file_type_not_allowed", 415);
}

function isUtf8Text(buf: Buffer): boolean {
  if (buf.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(0, 1_000_000));
    return true;
  } catch {
    return false;
  }
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(name).normalize("NFC").replace(/[\u0000-\u001F\u007F<>:"/\\|?*]/g, "_").trim();
  return (base || "file").slice(0, 200);
}

/** ClamAV clamd INSTREAM scan. Returns "clean" or "unscanned"; throws file_infected. */
export async function scanFile(buf: Buffer): Promise<"clean" | "unscanned"> {
  const { CLAMAV_HOST, CLAMAV_PORT, REQUIRE_FILE_SCAN } = env();
  if (!CLAMAV_HOST) {
    if (REQUIRE_FILE_SCAN === "true") throw new AppError("file_scan_unavailable", 503);
    return "unscanned";
  }
  let verdict: string;
  try {
    verdict = await clamdInstream(CLAMAV_HOST, CLAMAV_PORT, buf);
  } catch {
    if (REQUIRE_FILE_SCAN === "true") throw new AppError("file_scan_unavailable", 503);
    return "unscanned";
  }
  if (/FOUND/.test(verdict)) throw new AppError("file_infected", 422);
  if (!/OK/.test(verdict)) {
    if (REQUIRE_FILE_SCAN === "true") throw new AppError("file_scan_unavailable", 503);
    return "unscanned";
  }
  return "clean";
}

export function clamdInstream(host: string, port: number, buf: Buffer, timeoutMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    const chunks: Buffer[] = [];
    sock.setTimeout(timeoutMs, () => sock.destroy(new Error("clamd timeout")));
    sock.on("error", reject);
    sock.on("data", (d) => chunks.push(Buffer.from(d)));
    sock.on("end", () => resolve(Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim()));
    sock.on("connect", () => {
      sock.write("zINSTREAM\0");
      for (let i = 0; i < buf.length; i += 64 * 1024) {
        const part = buf.subarray(i, i + 64 * 1024);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(part.length);
        sock.write(len);
        sock.write(part);
      }
      sock.end(Buffer.alloc(4));
    });
  });
}

export async function clamdPing(): Promise<boolean | null> {
  const { CLAMAV_HOST, CLAMAV_PORT } = env();
  if (!CLAMAV_HOST) return null;
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: CLAMAV_HOST, port: CLAMAV_PORT });
    let out = "";
    sock.setTimeout(3000, () => { sock.destroy(); resolve(false); });
    sock.on("error", () => resolve(false));
    sock.on("data", (d) => (out += d.toString()));
    sock.on("end", () => resolve(out.includes("PONG")));
    sock.on("connect", () => sock.end("zPING\0"));
  });
}

/** Extract text for the model. Returns null for images. */
export async function extractText(buf: Buffer, d: Detected): Promise<{ text: string; meta: Record<string, unknown> } | null> {
  if (d.kind === "image") return null;
  try {
    if (d.mime === "application/pdf") {
      const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      const { totalPages, text } = await pdfText(pdf, { mergePages: false });
      const pages = (text as string[]).map((t, i) => `[Page ${i + 1}]\n${t}`).join("\n\n");
      return { text: pages, meta: { pages: totalPages } };
    }
    if (d.ext === "docx") {
      const mammoth = await import("mammoth");
      const r = await mammoth.extractRawText({ buffer: buf });
      return { text: r.value, meta: {} };
    }
    const text = buf.toString("utf8");
    if (d.kind === "data") return analyzeCsv(text, d.ext === "tsv" ? "\t" : undefined);
    return { text, meta: {} };
  } catch {
    throw new AppError("file_unreadable", 422);
  }
}

/** Data analysis: column profiling with descriptive statistics, plus the raw data for the model. */
export function analyzeCsv(text: string, delimiter?: string): { text: string; meta: Record<string, unknown> } {
  const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true, delimiter });
  const rows = parsed.data;
  const cols = parsed.meta.fields ?? [];
  const profile = cols.map((c) => {
    const values = rows.map((r) => (r[c] ?? "").trim()).filter((v) => v !== "");
    const nums = values.map((v) => Number(v.replace(/,/g, ""))).filter((n) => Number.isFinite(n));
    if (values.length && nums.length / values.length >= 0.9) {
      const sorted = [...nums].sort((a, b) => a - b);
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
      const sd = Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, nums.length - 1));
      const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
      return { column: c, type: "numeric", count: nums.length, missing: rows.length - values.length, min: sorted[0], max: sorted[sorted.length - 1], mean: round(mean), median: round(median), std: round(sd), sum: round(nums.reduce((a, b) => a + b, 0)) };
    }
    const freq = new Map<string, number>();
    for (const v of values) freq.set(v, (freq.get(v) ?? 0) + 1);
    const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([value, count]) => ({ value: value.slice(0, 80), count }));
    return { column: c, type: "text", count: values.length, missing: rows.length - values.length, distinct: freq.size, top };
  });
  const summary = `Dataset profile (computed exactly by the server over all ${rows.length} rows, ${cols.length} columns):\n${JSON.stringify(profile, null, 1)}`;
  return { text: `${summary}\n\nRaw data:\n${text}`, meta: { rows: rows.length, columns: cols.length, profile } };
}

function round(n: number) {
  return Math.round(n * 10_000) / 10_000;
}

// ---- Encrypted storage on disk ----
function storagePath(key: string) {
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(key)) throw new Error("invalid storage key");
  return path.resolve(env().UPLOAD_DIR, key + ".bin");
}

/**
 * Encrypt and write an upload. Server-side problems (bad ENCRYPTION_KEY, missing or
 * read-only storage, full disk) become a specific, logged error instead of a bare 500,
 * so users see what is wrong and admins can find the cause in the logs.
 */
export async function storeEncrypted(userId: string, fileId: string, buf: Buffer): Promise<string> {
  const key = `${userId}/${fileId}`;
  const p = storagePath(key);
  const keyProblem = encryptionKeyProblem();
  if (keyProblem) {
    const ref = await captureError("upload.encryption_key", new Error(keyProblem), {});
    throw new AppError("storage_misconfigured", 503, { ref });
  }
  try {
    await fs.mkdir(path.dirname(p), { recursive: true, mode: 0o700 });
    await fs.writeFile(p, encryptBytes(buf), { mode: 0o600 });
  } catch (e) {
    const errno = (e as NodeJS.ErrnoException).code ?? "unknown";
    const ref = await captureError("upload.storage", e, { errno, dir: env().UPLOAD_DIR });
    throw new AppError(errno === "ENOSPC" || errno === "EDQUOT" ? "storage_full" : "storage_unavailable", 503, { ref });
  }
  return key;
}

export async function readDecrypted(key: string): Promise<Buffer> {
  return decryptBytes(await fs.readFile(storagePath(key)));
}

export async function deleteStored(key: string) {
  await fs.rm(storagePath(key), { force: true });
}

export async function deleteUserStorage(userId: string) {
  if (!/^[0-9a-f-]{36}$/.test(userId)) return;
  await fs.rm(path.resolve(env().UPLOAD_DIR, userId), { recursive: true, force: true });
}
