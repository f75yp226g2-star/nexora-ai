import { ok, route, uuid } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { AppError, notFound } from "@/lib/server/errors";
import { captureError } from "@/lib/server/log";
import { deleteStored, readDecrypted } from "@/lib/server/files";

export const runtime = "nodejs";

type P = { id: string };

/** Download a file. Only the owner can read it (RLS). Served inertly: never rendered as active content. */
export const GET = route<P>({ auth: "user" }, async ({ req, session, params }) => {
  const id = uuid.parse(params.id);
  const f = await asUser(session.user, (tx) =>
    one<{ filename: string; mime: string; kind: string; storage_key: string }>(tx, "SELECT filename, mime, kind, storage_key FROM files WHERE id = $1", [id]),
  );
  if (!f) throw notFound();
  let data: Buffer;
  try {
    data = await readDecrypted(f.storage_key);
  } catch (e) {
    // Missing file: storage was not persistent (no volume) and the app was redeployed.
    // Decrypt failure: ENCRYPTION_KEY changed since the file was stored.
    const missing = (e as NodeJS.ErrnoException).code === "ENOENT";
    const ref = await captureError("file.read", e, { fileId: id, missing });
    throw new AppError(missing ? "file_missing" : "file_unreadable_storage", missing ? 410 : 500, { ref });
  }
  const inline = (f.kind === "image" || f.kind === "generated") && req.nextUrl.searchParams.get("download") !== "1";
  return new Response(new Uint8Array(data), {
    headers: {
      // Images keep their (sniffed, server-verified) type even when downloaded as an attachment.
      "Content-Type": f.kind === "image" || f.kind === "generated" ? f.mime : f.mime === "application/pdf" ? "application/pdf" : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.filename)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, max-age=3600",
    },
  });
});

export const DELETE = route<P>({ auth: "user" }, async ({ session, params }) => {
  const id = uuid.parse(params.id);
  const key = await asUser(session.user, async (tx) => {
    const r = await one<{ storage_key: string }>(tx, "DELETE FROM files WHERE id = $1 RETURNING storage_key", [id]);
    return r?.storage_key;
  });
  if (!key) throw notFound();
  await deleteStored(key);
  return ok();
});
