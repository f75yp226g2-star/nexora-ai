import crypto from "node:crypto";
import { ok, route } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { getSettings } from "@/lib/server/settings";
import { sha256 } from "@/lib/server/crypto";
import {
  IMAGE_MAX_BYTES, MAX_STORED_TEXT, deleteStored, detectFile, extractText, sanitizeFilename, scanFile, storeEncrypted,
} from "@/lib/server/files";

export const runtime = "nodejs";

/** Upload: size limit → content sniffing → virus scan → text extraction → encrypted storage. */
export const POST = route({ auth: "user" }, async ({ req, session }) => {
  const user = session.user;
  const settings = await getSettings();
  if (!settings.features.file_upload) throw new AppError("feature_disabled", 403);
  await enforce(`upload:${user.id}`, 60, 3600);

  const maxBytes = settings.limits.max_upload_mb * 1024 * 1024;
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > maxBytes + 64 * 1024) throw new AppError("file_too_large", 413, { maxMb: settings.limits.max_upload_mb });

  // A body that is cut off on the way (flaky mobile connection, proxy limit) fails to parse:
  // say so instead of a generic validation error.
  const form = await req.formData().catch(() => null);
  if (!form) throw new AppError("upload_malformed", 400);
  const file = form.get("file");
  if (!(file instanceof File)) throw new AppError("upload_malformed", 400);
  if (file.size === 0) throw new AppError("file_empty", 400);
  if (file.size > maxBytes) throw new AppError("file_too_large", 413, { maxMb: settings.limits.max_upload_mb });

  const buf = Buffer.from(await file.arrayBuffer());
  const filename = sanitizeFilename(file.name);
  const detected = detectFile(buf, filename);
  if (detected.kind === "image" && buf.length > IMAGE_MAX_BYTES) throw new AppError("image_too_large", 413, { maxMb: IMAGE_MAX_BYTES / 1024 / 1024 });

  const scanStatus = await scanFile(buf);
  const extracted = await extractText(buf, detected);
  let text = extracted?.text ?? null;
  let truncated = false;
  if (text && text.length > MAX_STORED_TEXT) {
    text = text.slice(0, MAX_STORED_TEXT);
    truncated = true;
  }

  const id = crypto.randomUUID();
  const storageKey = await storeEncrypted(user.id, id, buf);
  try {
    const row = await asUser(user, (tx) =>
      one(
        tx,
        `INSERT INTO files (id, user_id, filename, mime, kind, size_bytes, sha256, storage_key, scan_status, extracted_text, text_truncated, meta)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id, filename, mime, kind, size_bytes, scan_status, text_truncated, meta`,
        [id, user.id, filename, detected.mime, detected.kind, buf.length, sha256(buf), storageKey, scanStatus, text, truncated, JSON.stringify(extracted?.meta ?? {})],
      ),
    );
    return ok({ file: row });
  } catch (e) {
    await deleteStored(storageKey).catch(() => {});
    throw e;
  }
});
