/**
 * A small in-memory ring of the latest client errors on this page (uncaught errors, unhandled
 * rejections, console.error). Only kept in memory, never persisted; the Feedback sheet shows it
 * and attaches it only while "Include diagnostics" is on.
 */
export type RecentError = { message: string; at: string };

const MAX = 10;
const ring: RecentError[] = [];

export function recordClientError(message: unknown) {
  let text: string;
  if (message instanceof Error) text = `${message.name}: ${message.message}`;
  else if (typeof message === "string") text = message;
  else {
    try { text = JSON.stringify(message); } catch { text = String(message); }
  }
  text = (text ?? "").trim().slice(0, 500);
  if (!text) return;
  ring.push({ message: text, at: new Date().toISOString() });
  if (ring.length > MAX) ring.splice(0, ring.length - MAX);
}

export function recentClientErrors(): RecentError[] {
  return ring.slice();
}
