/**
 * Preloaded into the production server (node -r scripts/ip-guard.cjs).
 *
 * Next.js forwards a client-supplied X-Forwarded-For header unchanged and route
 * handlers cannot see the TCP peer address, so a client could otherwise choose
 * its own IP (bypassing per-IP rate limits and forging audit-log IPs).
 * Here we stamp the real peer address at the socket level:
 *   TRUSTED_PROXY_HOPS=0  → header is replaced by the peer address
 *   TRUSTED_PROXY_HOPS=N  → peer address is appended; lib/server/api.ts clientIp()
 *                           then trusts only the N right-most proxy-added entries.
 */
const http = require("node:http");

const hops = Number(process.env.TRUSTED_PROXY_HOPS || 0);
const emit = http.Server.prototype.emit;

http.Server.prototype.emit = function patchedEmit(event, req) {
  if (event === "request" && req && req.socket && req.headers) {
    const peer = req.socket.remoteAddress || "unknown";
    const prior = hops > 0 ? String(req.headers["x-forwarded-for"] || "").trim() : "";
    req.headers["x-forwarded-for"] = prior ? `${prior}, ${peer}` : peer;
  }
  return emit.apply(this, arguments);
};
