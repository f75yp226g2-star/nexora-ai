import { NextResponse } from "next/server";
import { z } from "zod";
import { body, route } from "@/lib/server/api";
import { asSystem } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { getSettings } from "@/lib/server/settings";
import { clearedSessionCookie, createSession, sessionCookie, sessionFromRequest } from "@/lib/server/auth";
import { cleanupIdleGuests, createGuest, deleteGuest } from "@/lib/server/guests";
import { captureError } from "@/lib/server/log";
import { localeSchema } from "@/lib/validation";

const schema = z.object({ locale: localeSchema.optional().default("en") });

/** "Continue as guest": creates a temporary account and signs it in. */
export const POST = route({ auth: "none" }, async ({ req, ip }) => {
  const settings = await getSettings();
  if (!settings.features.guest_access) throw new AppError("guest_disabled", 403);
  await enforce(`guest:ip:${ip}`, 10, 3600);
  const input = await body(req, schema);

  // Already signed in (refresh, double click): keep the existing session instead of stacking guests.
  const existing = await sessionFromRequest(req);
  if (existing && !existing.mfaPending) return NextResponse.json({ ok: true, reused: true });

  const userId = await createGuest(input.locale, ip);
  const token = await createSession(userId, { mfaPending: false, ip, userAgent: req.headers.get("user-agent") ?? "" });
  void cleanupIdleGuests().catch((e) => captureError("guest.cleanup", e));
  const res = NextResponse.json({ ok: true });
  res.cookies.set(sessionCookie(token));
  return res;
});

/** "Exit guest": deletes the guest account with all its chats and files, and signs out. */
export const DELETE = route({ auth: "user", verified: false }, async ({ session }) => {
  if (!session.user.isGuest) throw new AppError("forbidden", 403);
  await asSystem((tx) => tx.query("DELETE FROM sessions WHERE user_id = $1", [session.user.id]));
  await deleteGuest(session.user.id);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(clearedSessionCookie());
  return res;
});
