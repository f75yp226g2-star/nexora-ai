import { NextResponse } from "next/server";
import { z } from "zod";
import { body, route } from "@/lib/server/api";
import { asSystem, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { verifyPassword } from "@/lib/server/crypto";
import { clearedSessionCookie } from "@/lib/server/auth";
import { deleteUserStorage } from "@/lib/server/files";
import { audit } from "@/lib/server/log";

const schema = z.object({ password: z.string().min(1).max(200), confirmEmail: z.string().trim().toLowerCase() });

/** Permanently deletes the account; database rows cascade, encrypted files are removed from storage. */
export const POST = route({ auth: "user", verified: false }, async ({ req, session, ip }) => {
  // Guests have no password or email; they keep their data only until they exit.
  if (session.user.isGuest) throw new AppError("guest_not_allowed", 403);
  await enforce(`delete:${session.user.id}`, 5, 3600);
  const input = await body(req, schema);
  if (input.confirmEmail !== session.user.email.toLowerCase()) throw new AppError("validation");
  const u = await asSystem((tx) => one<{ password_hash: string; role: string }>(tx, "SELECT password_hash, role FROM users WHERE id = $1", [session.user.id]));
  if (!u || !(await verifyPassword(input.password, u.password_hash))) throw new AppError("wrong_password");
  await asSystem(async (tx) => {
    if (u.role === "admin") {
      const others = await one<{ n: number }>(tx, "SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND status = 'active' AND id <> $1", [session.user.id]);
      if (!others?.n) throw new AppError("cannot_modify_self", 400);
    }
    await audit(tx, { actorId: null, action: "user.self_deleted", targetType: "user", targetId: session.user.id, ip });
    await tx.query("DELETE FROM users WHERE id = $1", [session.user.id]);
  });
  await deleteUserStorage(session.user.id);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(clearedSessionCookie());
  return res;
});
