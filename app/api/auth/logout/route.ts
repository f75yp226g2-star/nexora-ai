import { NextResponse } from "next/server";
import { route } from "@/lib/server/api";
import { asSystem } from "@/lib/server/db";
import { clearedSessionCookie, sessionFromRequest } from "@/lib/server/auth";

export const POST = route({ auth: "none" }, async ({ req }) => {
  // Also ends half-authenticated (MFA pending) sessions.
  const s = await sessionFromRequest(req);
  if (s) await asSystem((tx) => tx.query("DELETE FROM sessions WHERE id = $1", [s.id]));
  const res = NextResponse.json({ ok: true });
  res.cookies.set(clearedSessionCookie());
  return res;
});
