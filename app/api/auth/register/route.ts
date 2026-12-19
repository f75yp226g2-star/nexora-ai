import { NextResponse } from "next/server";
import { z } from "zod";
import { body, route } from "@/lib/server/api";
import { asSystem, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { getSettings } from "@/lib/server/settings";
import { hashPassword } from "@/lib/server/crypto";
import { createSession, isEmailVerificationRequired, sessionCookie } from "@/lib/server/auth";
import { issueEmailToken } from "@/lib/server/users";
import { audit } from "@/lib/server/log";
import { displayNameSchema, emailSchema, isStrongPassword, localeSchema, passwordSchema } from "@/lib/validation";

const schema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema.optional().default(""),
  locale: localeSchema.optional().default("en"),
});

export const POST = route({ auth: "none" }, async ({ req, ip }) => {
  await enforce(`register:ip:${ip}`, 10, 3600);
  const input = await body(req, schema);
  const settings = await getSettings();
  if (!settings.features.registration_open) throw new AppError("registration_closed", 403);
  if (!isStrongPassword(input.password)) throw new AppError("weak_password");

  const passwordHash = await hashPassword(input.password);
  const verificationRequired = isEmailVerificationRequired();
  const user = await asSystem(async (tx) => {
    const exists = await one(tx, "SELECT 1 FROM users WHERE lower(email) = $1", [input.email]);
    if (exists) throw new AppError("email_taken", 409);
    const row = await one<{ id: string }>(
      tx,
      `INSERT INTO users (email, password_hash, display_name, locale, email_verified_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [input.email, passwordHash, input.displayName, input.locale, verificationRequired ? null : new Date()],
    );
    await audit(tx, { actorId: row!.id, action: "user.register", targetType: "user", targetId: row!.id, ip });
    return row!;
  });

  let delivered = true;
  if (verificationRequired) {
    delivered = (await issueEmailToken(user.id, input.email, input.locale, "verify")).delivered;
  }
  const token = await createSession(user.id, { mfaPending: false, ip, userAgent: req.headers.get("user-agent") ?? "" });
  const res = NextResponse.json({ ok: true, verificationRequired, emailDelivered: delivered });
  res.cookies.set(sessionCookie(token));
  return res;
});
