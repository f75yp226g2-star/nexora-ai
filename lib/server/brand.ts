import "server-only";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Tx } from "./db";
import { asSystem, one } from "./db";
import { AppError } from "./errors";

/**
 * Assistant avatar / brand icon.
 * Priority: an icon uploaded by an admin (stored in platform_settings) → a file placed in
 * public/assets (assistant-avatar.svg|png|webp|jpg) → null, meaning the built-in SVG emblem.
 */
const KEY = "brand.assistant_icon";
export const BRAND_ICON_MAX_BYTES = 256 * 1024;
const ASSET_NAMES = ["assistant-avatar.svg", "assistant-avatar.png", "assistant-avatar.webp", "assistant-avatar.jpg"];

export const ICON_MIMES = ["image/svg+xml", "image/png", "image/webp", "image/jpeg"] as const;
type IconMime = (typeof ICON_MIMES)[number];
type StoredIcon = { mime: IconMime; data: string; version: string };

export const brandIconInput = z.object({ mime: z.enum(ICON_MIMES), data: z.string().min(1).max(Math.ceil((BRAND_ICON_MAX_BYTES * 4) / 3) + 8) });

/** Accepts only real images; SVGs must not contain scripts, event handlers, external references or embedded HTML. */
export function validateIcon(mime: IconMime, buf: Buffer): void {
  if (!buf.length || buf.length > BRAND_ICON_MAX_BYTES) throw new AppError("brand_icon_invalid", 413);
  const magic: Record<Exclude<IconMime, "image/svg+xml">, (b: Buffer) => boolean> = {
    "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
  };
  if (mime !== "image/svg+xml") {
    if (!magic[mime](buf)) throw new AppError("brand_icon_invalid", 415);
    return;
  }
  const text = buf.toString("utf8");
  if (!/<svg[\s>]/i.test(text)) throw new AppError("brand_icon_invalid", 415);
  const forbidden = [/<script/i, /\son[a-z]+\s*=/i, /javascript:/i, /<foreignObject/i, /<iframe|<embed|<object/i, /(?:xlink:)?href\s*=\s*["']\s*(?!#|data:image\/)/i, /@import/i, /<!ENTITY/i];
  if (forbidden.some((re) => re.test(text))) throw new AppError("brand_icon_invalid", 415);
}

async function readStored(tx: Tx): Promise<StoredIcon | null> {
  const row = await one<{ value: StoredIcon }>(tx, "SELECT value FROM platform_settings WHERE key = $1", [KEY]);
  const v = row?.value;
  return v && ICON_MIMES.includes(v.mime) && typeof v.data === "string" ? v : null;
}

function assetFile(): string | null {
  const dir = path.join(process.cwd(), "public", "assets");
  for (const name of ASSET_NAMES) {
    try {
      if (fs.statSync(path.join(dir, name)).isFile()) return name;
    } catch {
      // not present
    }
  }
  return null;
}

/** URL of the assistant avatar for the client, or null for the built-in emblem. */
export async function assistantIconUrl(): Promise<string | null> {
  const stored = await asSystem(readStored).catch(() => null);
  if (stored) return `/api/brand/icon?v=${encodeURIComponent(stored.version)}`;
  const asset = assetFile();
  return asset ? `/assets/${asset}` : null;
}

export async function getStoredIcon(): Promise<{ mime: IconMime; body: Buffer } | null> {
  const stored = await asSystem(readStored);
  return stored ? { mime: stored.mime, body: Buffer.from(stored.data, "base64") } : null;
}

export async function saveIcon(tx: Tx, mime: IconMime, buf: Buffer, actorId: string) {
  validateIcon(mime, buf);
  const value: StoredIcon = { mime, data: buf.toString("base64"), version: Date.now().toString(36) };
  await tx.query(
    `INSERT INTO platform_settings (key, value, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [KEY, JSON.stringify(value), actorId],
  );
}

export async function deleteIcon(tx: Tx) {
  await tx.query("DELETE FROM platform_settings WHERE key = $1", [KEY]);
}
