import "server-only";
import { normalizePreferences, type UserPreferences } from "@/lib/preferences";
import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { asSystem, one, type Role } from "./db";
import { env, isProd } from "./env";
import { randomToken, sha256 } from "./crypto";

export const sessionCookieName = () => (isProd() ? "__Host-nexora_session" : "nexora_session");
export const CSRF_COOKIE = "nexora_csrf";

export type SessionUser = {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  emailVerified: boolean;
  mfaEnabled: boolean;
  locale: string;
  theme: "system" | "dark" | "light";
  memoryEnabled: boolean;
  saveHistory: boolean;
  customInstructions: string;
  defaultModelId: string | null;
  preferences: UserPreferences;
  isGuest: boolean;
  /** Versioned URL of the custom profile picture, or null for the initial-letter avatar. */
  avatarUrl: string | null;
};

export type Session = { id: string; user: SessionUser; mfaPending: boolean };

type Row = {
  sid: string; mfa_pending: boolean; last_seen_at: Date; id: string; email: string; display_name: string; role: Role;
  status: string; email_verified_at: Date | null; mfa_enabled: boolean; locale: string; theme: SessionUser["theme"];
  memory_enabled: boolean; save_history: boolean; custom_instructions: string; default_model_id: string | null; preferences: unknown; is_guest: boolean;
  avatar_at: Date | null;
};

export async function loadSession(token: string | undefined | null): Promise<Session | null> {
  if (!token || token.length > 200) return null;
  const sid = sha256(token);
  return asSystem(async (tx) => {
    const row = await one<Row>(
      tx,
      `SELECT s.id AS sid, s.mfa_pending, s.last_seen_at, u.id, u.email, u.display_name, u.role, u.status,
              u.email_verified_at, u.mfa_enabled, u.locale, u.theme, u.memory_enabled, u.save_history,
              u.custom_instructions, u.default_model_id, u.preferences, u.is_guest, a.updated_at AS avatar_at
         FROM sessions s JOIN users u ON u.id = s.user_id
         LEFT JOIN user_avatars a ON a.user_id = u.id
        WHERE s.id = $1 AND s.expires_at > now()`,
      [sid],
    );
    if (!row || row.status !== "active") return null;
    if (Date.now() - new Date(row.last_seen_at).getTime() > 5 * 60_000) {
      // Rolling expiry, refreshed at most every 5 minutes.
      await tx.query(
        "UPDATE sessions SET last_seen_at = now(), expires_at = now() + make_interval(days => $2) WHERE id = $1",
        [sid, env().SESSION_TTL_DAYS],
      );
    }
    return {
      id: sid,
      mfaPending: row.mfa_pending,
      user: {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role,
        emailVerified: Boolean(row.email_verified_at),
        mfaEnabled: row.mfa_enabled,
        locale: row.locale,
        theme: row.theme,
        memoryEnabled: row.memory_enabled,
        saveHistory: row.save_history,
        customInstructions: row.custom_instructions,
        defaultModelId: row.default_model_id,
        preferences: normalizePreferences(row.preferences),
        isGuest: row.is_guest,
        avatarUrl: row.avatar_at ? avatarUrl(row.avatar_at) : null,
      },
    };
  });
}

/** For server components / pages. */
export async function currentSession(): Promise<Session | null> {
  const jar = await cookies();
  return loadSession(jar.get(sessionCookieName())?.value);
}

export function sessionFromRequest(req: NextRequest) {
  return loadSession(req.cookies.get(sessionCookieName())?.value);
}

export async function createSession(userId: string, opts: { mfaPending: boolean; ip?: string; userAgent?: string }) {
  const token = randomToken(32);
  await asSystem(async (tx) => {
    await tx.query(
      `INSERT INTO sessions (id, user_id, mfa_pending, ip, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))`,
      [sha256(token), userId, opts.mfaPending, opts.ip ?? null, (opts.userAgent ?? "").slice(0, 300), opts.mfaPending ? 1 : env().SESSION_TTL_DAYS],
    );
    // Opportunistic cleanup of expired sessions.
    if (Math.random() < 0.05) await tx.query("DELETE FROM sessions WHERE expires_at < now()");
  });
  return token;
}

export function sessionCookie(token: string) {
  return {
    name: sessionCookieName(),
    value: token,
    httpOnly: true,
    secure: isProd(),
    sameSite: "lax" as const,
    path: "/",
    maxAge: env().SESSION_TTL_DAYS * 86400,
  };
}

export function clearedSessionCookie() {
  return { ...sessionCookie(""), maxAge: 0 };
}

export function isEmailVerificationRequired() {
  return env().REQUIRE_EMAIL_VERIFICATION === "true";
}

/** Profile picture URL; the version changes on every upload so caches never show an old photo. */
export function avatarUrl(updatedAt: Date): string {
  return `/api/account/avatar?v=${updatedAt.getTime().toString(36)}`;
}
