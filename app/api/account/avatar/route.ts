import { NextResponse } from "next/server";
import { ok, route } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { AppError, notFound } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { decryptBytes, encryptBytes } from "@/lib/server/crypto";
import { avatarUrl } from "@/lib/server/auth";
import { AVATAR_MAX_BYTES, detectAvatar } from "@/lib/avatar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The signed-in user's own profile picture. Never shared with other users. */
export const GET = route({ auth: "user", verified: false }, async ({ session }) => {
  const row = await asUser(session.user, (tx) => one<{ mime: string; data: Buffer }>(tx, "SELECT mime, data FROM user_avatars WHERE user_id = $1", [session.user.id]));
  if (!row) throw notFound();
  return new NextResponse(new Uint8Array(decryptBytes(row.data)), {
    headers: {
      "Content-Type": row.mime,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      // The URL is versioned (?v=…), so the browser may keep it until the next upload.
      "Cache-Control": "private, max-age=31536000, immutable",
      "Content-Disposition": "inline; filename=\"avatar\"",
    },
  });
});

/**
 * Upload a profile picture (multipart field "avatar"). The browser crops and re-encodes it to
 * a 256 px square first, which also strips camera metadata (EXIF location). The server checks
 * the real format by its bytes and the size, then stores it encrypted.
 */
export const PUT = route({ auth: "user", verified: false }, async ({ req, session }) => {
  const user = session.user;
  if (user.isGuest) throw new AppError("guest_not_allowed", 403);
  await enforce(`avatar:${user.id}`, 20, 3600);
  if (Number(req.headers.get("content-length") ?? 0) > AVATAR_MAX_BYTES + 32 * 1024) throw new AppError("avatar_too_large", 413);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new AppError("upload_malformed", 400);
  }
  const file = form.get("avatar");
  if (!(file instanceof Blob) || file.size === 0) throw new AppError("upload_malformed", 400);
  if (file.size > AVATAR_MAX_BYTES) throw new AppError("avatar_too_large", 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = detectAvatar(bytes);
  if (!mime) throw new AppError("avatar_invalid", 415);
  const row = await asUser(user, (tx) =>
    one<{ updated_at: Date }>(
      tx,
      `INSERT INTO user_avatars (user_id, mime, data) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now()
       RETURNING updated_at`,
      [user.id, mime, encryptBytes(bytes)],
    ),
  );
  return ok({ avatarUrl: avatarUrl(row!.updated_at) });
});

export const DELETE = route({ auth: "user", verified: false }, async ({ session }) => {
  await asUser(session.user, (tx) => tx.query("DELETE FROM user_avatars WHERE user_id = $1", [session.user.id]));
  return ok({ avatarUrl: null });
});
