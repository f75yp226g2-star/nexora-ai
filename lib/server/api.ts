import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { AppError } from "./errors";
import { captureError, errorRef } from "./log";
import { CSRF_COOKIE, isEmailVerificationRequired, sessionFromRequest, type Session } from "./auth";
import { env } from "./env";
import { safeEqual } from "./crypto";

export type AuthLevel = "none" | "optional" | "mfa_pending" | "user" | "staff" | "admin";

export type Ctx<P> = {
  req: NextRequest;
  params: P;
  ip: string;
  session: Session | null;
};

export type AuthedCtx<P> = Ctx<P> & { session: Session };

type Options = {
  auth: AuthLevel;
  /** Require a verified email (default true for user-level routes). */
  verified?: boolean;
};

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function clientIp(req: NextRequest): string {
  const xff = (req.headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const hops = env().TRUSTED_PROXY_HOPS;
  // In production scripts/ip-guard.cjs appends the TCP peer address as the last entry, so the
  // right-most `hops + 1` entries were added by infrastructure we trust; anything further left
  // is client-controlled and ignored.
  const ip = xff[xff.length - 1 - hops] ?? xff[0];
  return (ip || "unknown").slice(0, 64);
}

/** CSRF protection: same-origin check plus double-submit token for every state-changing request. */
export function checkCsrf(req: NextRequest) {
  const origin = req.headers.get("origin");
  const expected = new URL(env().APP_URL).origin;
  if (origin && origin !== expected) throw new AppError("csrf_failed", 403);
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw new AppError("csrf_failed", 403);
  const cookie = req.cookies.get(CSRF_COOKIE)?.value ?? "";
  const header = req.headers.get("x-csrf-token") ?? "";
  if (!cookie || !header || !safeEqual(cookie, header)) throw new AppError("csrf_failed", 403);
}

export function route<P = Record<string, string>>(
  opts: Options & { auth: "user" | "staff" | "admin" | "mfa_pending" },
  handler: (ctx: AuthedCtx<P>) => Promise<Response>,
): (req: NextRequest, segment: { params: Promise<P> }) => Promise<Response>;
export function route<P = Record<string, string>>(
  opts: Options,
  handler: (ctx: Ctx<P>) => Promise<Response>,
): (req: NextRequest, segment: { params: Promise<P> }) => Promise<Response>;
export function route<P>(opts: Options, handler: (ctx: AuthedCtx<P>) => Promise<Response>) {
  return async (req: NextRequest, segment: { params: Promise<P> }) => {
    try {
      if (UNSAFE.has(req.method)) checkCsrf(req);
      const session = opts.auth === "none" ? null : await sessionFromRequest(req);
      if (opts.auth === "mfa_pending") {
        if (!session || !session.mfaPending) throw new AppError("unauthorized", 401);
      } else if (opts.auth !== "none" && opts.auth !== "optional") {
        if (!session) throw new AppError("unauthorized", 401);
        if (session.mfaPending) throw new AppError("mfa_required", 401);
        if ((opts.verified ?? true) && isEmailVerificationRequired() && !session.user.emailVerified) {
          throw new AppError("email_not_verified", 403);
        }
        if (opts.auth === "staff" && !["admin", "moderator"].includes(session.user.role)) throw new AppError("forbidden", 403);
        if (opts.auth === "admin" && session.user.role !== "admin") throw new AppError("forbidden", 403);
      }
      const params = (await segment?.params) ?? ({} as P);
      const ctx = { req, params, ip: clientIp(req), session: session?.mfaPending && opts.auth === "optional" ? null : session };
      // For "none"/"optional" routes session may be null; their overload types handler ctx accordingly.
      const res = await handler(ctx as AuthedCtx<P>);
      res.headers.set("Cache-Control", "no-store");
      return res;
    } catch (e) {
      return errorResponse(e, req);
    }
  };
}

export function errorResponse(e: unknown, req?: NextRequest) {
  if (e instanceof AppError) {
    const res = NextResponse.json({ error: e.code, ...e.extra }, { status: e.status });
    if (e.status === 429 && typeof e.extra.retryAfter === "number") res.headers.set("Retry-After", String(e.extra.retryAfter));
    return res;
  }
  if (e instanceof ZodError) {
    return NextResponse.json(
      { error: "validation", fields: e.issues.map((i) => ({ path: i.path.join("."), code: i.code })) },
      { status: 400 },
    );
  }
  if (e instanceof SyntaxError) return NextResponse.json({ error: "validation" }, { status: 400 });
  // Unexpected failure: log it with a reference id the user can quote (search the logs for "ref").
  const ref = errorRef();
  void captureError("api", e, { ref, path: req?.nextUrl.pathname, method: req?.method });
  return NextResponse.json({ error: "internal", ref }, { status: 500 });
}

const MAX_JSON_BYTES = 1_000_000;

/** Parse and validate a JSON body with a size cap. */
export async function body<T extends z.ZodTypeAny>(req: NextRequest, schema: T): Promise<z.infer<T>> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_JSON_BYTES) throw new AppError("payload_too_large", 413);
  const text = await req.text();
  if (text.length > MAX_JSON_BYTES) throw new AppError("payload_too_large", 413);
  return schema.parse(text ? JSON.parse(text) : {});
}

export const ok = (data: unknown = { ok: true }, init?: ResponseInit) => NextResponse.json(data, init);

export const uuid = z.string().uuid();
