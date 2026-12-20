"use client";

import { useEffect } from "react";
import { csrfToken } from "@/lib/client/api";
import { recordClientError } from "@/lib/client/recent-errors";

/**
 * Reports uncaught browser errors to /api/client-errors for the admin error log, and keeps the
 * latest ones (plus console.error calls) in memory for the Feedback sheet's diagnostics.
 */
export function ErrorReporter() {
  useEffect(() => {
    let sent = 0;
    const report = (message: string, stack?: string) => {
      if (sent++ > 5) return;
      fetch("/api/client-errors", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken() },
        body: JSON.stringify({ message: message.slice(0, 2000), stack: stack?.slice(0, 8000), path: location.pathname }),
      }).catch(() => {});
    };
    const onError = (e: ErrorEvent) => {
      recordClientError(e.message);
      report(e.message, e.error?.stack);
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason;
      if (r?.name === "AbortError" || r?.name === "ApiError") return;
      recordClientError(String(r?.message ?? r));
      report(String(r?.message ?? r), r?.stack);
    };
    // Capture console.error for diagnostics only (not sent anywhere unless the user submits feedback).
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      try { recordClientError(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === "string" ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(" ")); } catch { /* never break logging */ }
      origError.apply(console, args);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      console.error = origError;
    };
  }, []);
  return null;
}
