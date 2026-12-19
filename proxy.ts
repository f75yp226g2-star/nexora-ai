import { NextResponse, type NextRequest } from "next/server";
import { LOCALE_COOKIE, isLocale, negotiateLocale } from "@/lib/i18n/config";

const CSRF_COOKIE = "nexora_csrf";

function randomHex(bytes: number) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Runs before every page/API request:
 *  - strict, nonce-based Content Security Policy for pages
 *  - issues the CSRF double-submit cookie
 *  - remembers the negotiated interface language
 */
export function proxy(req: NextRequest) {
  const isApi = req.nextUrl.pathname.startsWith("/api/");
  const isDev = process.env.NODE_ENV !== "production";
  const nonce = btoa(randomHex(16));

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Inline style attributes are needed by KaTeX math layout; scripts stay nonce-only.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const requestHeaders = new Headers(req.headers);
  if (!isApi) {
    requestHeaders.set("x-nonce", nonce);
    requestHeaders.set("Content-Security-Policy", csp);
  }
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  if (!isApi) res.headers.set("Content-Security-Policy", csp);

  const secure = !isDev;
  if (!req.cookies.get(CSRF_COOKIE)) {
    res.cookies.set({ name: CSRF_COOKIE, value: randomHex(32), httpOnly: false, sameSite: "strict", secure, path: "/" });
  }
  const current = req.cookies.get(LOCALE_COOKIE)?.value;
  if (!isApi && !isLocale(current)) {
    res.cookies.set({ name: LOCALE_COOKIE, value: negotiateLocale(req.headers.get("accept-language")), sameSite: "lax", secure, path: "/", maxAge: 365 * 86400 });
  }
  return res;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico|icon.svg|icons/|manifest.webmanifest|sw.js).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
