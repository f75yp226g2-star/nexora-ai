import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { checkCsrf, clientIp } from "@/lib/server/api";
import { resetEnvCache } from "@/lib/server/env";

const mk = (headers: Record<string, string>, method = "POST") => new NextRequest("http://localhost:3000/api/x", { method, headers });

afterEach(() => {
  delete process.env.TRUSTED_PROXY_HOPS;
  resetEnvCache();
});

describe("client IP", () => {
  it("with no trusted proxy, uses the peer address stamped last by ip-guard", () => {
    expect(clientIp(mk({ "x-forwarded-for": "127.0.0.9" }))).toBe("127.0.0.9");
  });
  it("with one trusted proxy, ignores client-forged entries further left", () => {
    process.env.TRUSTED_PROXY_HOPS = "1";
    resetEnvCache();
    // client forged "6.6.6.6", proxy appended the real client 203.0.113.7, ip-guard appended the proxy.
    expect(clientIp(mk({ "x-forwarded-for": "6.6.6.6, 203.0.113.7, 10.0.0.2" }))).toBe("203.0.113.7");
  });
});

describe("CSRF protection", () => {
  const good = { origin: "http://localhost:3000", cookie: "nexora_csrf=tok123", "x-csrf-token": "tok123" };
  it("accepts same-origin requests with matching double-submit token", () => {
    expect(() => checkCsrf(mk(good))).not.toThrow();
  });
  it("rejects a missing or mismatched token", () => {
    expect(() => checkCsrf(mk({ ...good, "x-csrf-token": "nope" }))).toThrow(/csrf_failed/);
    expect(() => checkCsrf(mk({ origin: good.origin, cookie: good.cookie }))).toThrow(/csrf_failed/);
  });
  it("rejects cross-site origins even with a token", () => {
    expect(() => checkCsrf(mk({ ...good, origin: "https://evil.example" }))).toThrow(/csrf_failed/);
    expect(() => checkCsrf(mk({ ...good, "sec-fetch-site": "cross-site" }))).toThrow(/csrf_failed/);
  });
});
