"use client";

import { useEffect } from "react";
import { csrfToken } from "@/lib/client/api";

/** Reports uncaught browser errors to /api/client-errors for the admin error log. */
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
    const onError = (e: ErrorEvent) => report(e.message, e.error?.stack);
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason;
      if (r?.name === "AbortError" || r?.name === "ApiError") return;
      report(String(r?.message ?? r), r?.stack);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
