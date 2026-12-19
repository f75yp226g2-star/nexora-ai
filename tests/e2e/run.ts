/**
 * End-to-end test: drives the real app in Chromium against a running server.
 *
 *   E2E_BASE_URL=http://localhost:3000 E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... npm run test:e2e
 *
 * The admin connects a local OpenAI-compatible test server (tests/e2e/mock-openai.ts)
 * through the admin API, exactly as they would a real provider, so the whole path —
 * provider config, encrypted key, streaming, persistence, usage accounting, exports —
 * is exercised without a paid key. Everything it creates is removed at the end.
 */
import assert from "node:assert/strict";
import { chromium, type APIRequestContext, type Page } from "playwright";
import { startMockOpenAI } from "./mock-openai";
import { startMockGemini } from "./mock-gemini";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error("Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (create one with npm run create-admin).");
  process.exit(1);
}

let step = 0;
const ok = (msg: string) => console.log(`  ✓ ${++step}. ${msg}`);

async function csrf(api: APIRequestContext) {
  const state = await api.storageState();
  return state.cookies.find((c) => c.name === "nexora_csrf")?.value ?? "";
}

async function call(api: APIRequestContext, method: string, path: string, data?: unknown) {
  const res = await api.fetch(`${BASE}${path}`, {
    method,
    data,
    headers: { "x-csrf-token": await csrf(api), origin: BASE },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok()) throw new Error(`${method} ${path} → ${res.status()} ${JSON.stringify(body)}`);
  return body;
}

async function login(page: Page, email: string, password: string) {
  await page.goto(`${BASE}/login`);
  await page.waitForLoadState("networkidle");
  await page.fill("input[type=email]", email);
  await page.fill("input[type=password]", password);
  await page.locator("form button.btn-primary").click();
}

async function main() {
  const mock = await startMockOpenAI(0, "e2e-key");
  const gmock = await startMockGemini(0, "gemini-e2e-key");
  let geminiProviderId: string | null = null;
  const browser = await chromium.launch();
  const errors: string[] = [];
  let providerId: string | null = null;
  const admin = await browser.newContext();
  const adminPage = await admin.newPage();
  try {
    // --- Security headers & CSRF ---
    const home = await adminPage.goto(BASE);
    const csp = home!.headers()["content-security-policy"] ?? "";
    assert.match(csp, /script-src[^;]*'nonce-/);
    assert.equal(home!.headers()["x-frame-options"], "DENY");
    assert.equal(home!.headers()["x-content-type-options"], "nosniff");
    const noCsrf = await admin.request.post(`${BASE}/api/auth/login`, { data: { email: "x@y.z", password: "x" } });
    assert.equal(noCsrf.status(), 403);
    ok("security headers (nonce CSP, frame, nosniff) and CSRF rejection");

    // --- Admin connects a provider ---
    await login(adminPage, ADMIN_EMAIL!, ADMIN_PASSWORD!);
    await adminPage.waitForURL(/\/(chat|mfa)/);
    assert.ok(!adminPage.url().includes("/mfa"), "E2E admin must not have 2FA enabled");
    const p = await call(admin.request, "POST", "/api/admin/providers", { type: "openai_compatible", name: "E2E mock", baseUrl: mock.url, apiKey: "e2e-key" });
    providerId = p.provider.id;
    assert.equal(p.provider.key.source, "stored");
    assert.ok(!JSON.stringify(p).includes("e2e-key"), "API key must never be returned to the browser");
    const listed = await call(admin.request, "GET", `/api/admin/providers/${providerId}/models`);
    assert.equal(listed.ok, true);
    await call(admin.request, "POST", `/api/admin/providers/${providerId}/models`, { import: [listed.models[0]] });
    const all = await call(admin.request, "GET", "/api/admin/providers");
    const model = all.models.find((m: { provider_id: string }) => m.provider_id === providerId);
    await call(admin.request, "PATCH", `/api/admin/models/${model.id}`, { enabled: true, inputPricePerMtok: 1, outputPricePerMtok: 2 });
    ok("admin adds provider (key encrypted, never echoed), tests connection, imports and enables a model");

    // --- New user registers ---
    const userCtx = await browser.newContext();
    const page = await userCtx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const email = `e2e-${Date.now()}@example.test`;
    const password = "E2e-password-123";
    await page.goto(`${BASE}/register`);
    await page.waitForLoadState("networkidle");
    await page.fill("input[type=email]", email);
    await page.fill("input[type=password]", password);
    await page.locator("form button.btn-primary").click();
    await page.waitForURL(/\/(verify-email|chat)/);
    const needsVerification = page.url().includes("verify-email");
    if (needsVerification) {
      // Unverified users cannot use the API.
      const blocked = await userCtx.request.get(`${BASE}/api/conversations`);
      assert.equal(blocked.status(), 403);
      const users = await call(admin.request, "GET", `/api/admin/users?q=${encodeURIComponent(email)}`);
      await call(admin.request, "PATCH", `/api/admin/users/${users.users[0].id}`, { verifyEmail: true });
      await page.goto(`${BASE}/chat`);
    }
    await page.waitForURL(/\/chat/);
    ok(`user registers${needsVerification ? ", is blocked until verified, then verified by admin" : ""}`);

    // --- Chat with streaming ---
    await page.waitForLoadState("networkidle");
    await page.locator("header select").first().selectOption({ label: `${model.display_name} · E2E mock` });
    const box = page.locator("textarea").first();
    await box.fill("Explain **RTL** layouts");
    await box.press("Enter");
    await page.getByText("Echo: Explain").waitFor({ timeout: 15_000 });
    await page.waitForURL(/\/chat\/[0-9a-f-]{36}/);
    const convId = page.url().split("/").pop()!;
    const lastReq = mock.requests.at(-1)!;
    assert.equal(lastReq.auth, "Bearer e2e-key");
    ok("user chats; reply streams from the configured provider and the conversation gets a URL");

    // --- Persistence, rename, search, export ---
    await page.reload();
    await page.getByText("Echo: Explain").waitFor();
    await call(userCtx.request, "PATCH", `/api/conversations/${convId}`, { title: "Renamed by e2e" });
    const found = await call(userCtx.request, "GET", `/api/conversations?q=${encodeURIComponent("Renamed by")}`);
    assert.equal(found.conversations[0]?.id, convId);
    const md = await userCtx.request.get(`${BASE}/api/conversations/${convId}/export?format=md`);
    assert.equal(md.status(), 200);
    assert.match(await md.text(), /Echo: Explain/);
    const docx = await userCtx.request.get(`${BASE}/api/conversations/${convId}/export?format=docx`);
    assert.equal(docx.status(), 200);
    assert.equal((await docx.body()).subarray(0, 2).toString(), "PK");
    ok("history persists, rename + search work, Markdown and DOCX export work");

    // --- Google Gemini (official SDK) through the real chat UI ---
    const gp = await call(admin.request, "POST", "/api/admin/providers", { type: "google", name: "E2E Gemini", baseUrl: gmock.url, apiKey: "gemini-e2e-key" });
    geminiProviderId = gp.provider.id;
    assert.ok(!JSON.stringify(gp).includes("gemini-e2e-key"), "Gemini key must never be returned to the browser");
    const gList = await call(admin.request, "GET", `/api/admin/providers/${geminiProviderId}/models`);
    assert.equal(gList.ok, true);
    assert.deepEqual(gList.models.map((m: { id: string }) => m.id), ["gemini-3.5-flash-lite"]);
    await call(admin.request, "POST", `/api/admin/providers/${geminiProviderId}/models`, { import: gList.models });
    const gAll = await call(admin.request, "GET", "/api/admin/providers");
    const gModel = gAll.models.find((m: { provider_id: string }) => m.provider_id === geminiProviderId);
    await call(admin.request, "PATCH", `/api/admin/models/${gModel.id}`, { enabled: true });
    const gTest = await call(admin.request, "GET", `/api/admin/providers/${geminiProviderId}/models`);
    assert.deepEqual(gTest.chat, { ok: true, model: gModel.display_name }, "Test connection sends a real chat request");

    await page.goto(`${BASE}/chat`);
    await page.waitForLoadState("networkidle");
    await page.locator("header select").first().selectOption({ label: `${gModel.display_name} · E2E Gemini` });
    await box.fill("مرحبا، اسمي سارة");
    await box.press("Enter");
    await page.getByText("Gemini: مرحبا، اسمي سارة (turns: 1)").waitFor({ timeout: 15_000 });
    await page.waitForURL(/\/chat\/[0-9a-f-]{36}/);
    await box.fill("שלום, מה השם שלי?");
    await box.press("Enter");
    await page.getByText("Gemini: שלום, מה השם שלי? (turns: 3)").waitFor({ timeout: 15_000 });
    const gReq = gmock.requests.filter((r) => r.path.includes("streamGenerateContent")).at(-1)!;
    assert.equal(gReq.key, "gemini-e2e-key");
    assert.equal(gReq.path, "/v1/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse");
    assert.deepEqual(gReq.body.contents.map((c: { role: string }) => c.role), ["user", "model", "user"]);
    assert.match(JSON.stringify(gReq.body.contents[0]), /اسمي سارة/);
    assert.match(JSON.stringify(gReq.body.contents[1]), /Gemini: مرحبا/);
    assert.ok(gReq.body.systemInstruction, "system prompt sent as systemInstruction");
    const sysText = JSON.stringify(gReq.body.systemInstruction);
    assert.match(sysText, /NEXORA AI/);
    assert.match(sysText, /Yazan Mohammad Abu Raad/);
    assert.match(sysText, /يزن محمد أبو رعد/);
    assert.ok(await page.locator(".assistant-emblem").first().isVisible(), "assistant replies show the SVG emblem, not a letter box");
    const gConv = page.url().split("/").pop()!;
    await page.reload();
    await page.getByText("Gemini: שלום, מה השם שלי? (turns: 3)").waitFor();
    ok("Gemini (official SDK) streams replies in Arabic and Hebrew, with full conversation history, and history persists");

    // --- Settings window: appearance, chat behaviour (tone, enter-to-send, streaming) ---
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("radio", { name: "Large" }).click();
    await page.waitForFunction(() => document.documentElement.dataset.font === "lg");
    await dlg.getByRole("radio", { name: "Compact" }).click();
    await page.waitForFunction(() => document.documentElement.dataset.density === "compact");
    await dlg.getByRole("tab", { name: "Chat" }).click();
    await dlg.getByLabel("Response tone").selectOption("concise");
    await dlg.getByRole("switch", { name: "Enter to send" }).click();
    await dlg.getByRole("switch", { name: "Stream responses" }).click();
    await dlg.getByText("Saved").first().waitFor();
    await page.keyboard.press("Escape");
    await page.reload();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.font), "lg", "font size persists across reloads");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.density), "compact");
    await box.fill("Line one");
    await box.press("Enter");
    assert.equal(await box.inputValue(), "Line one\n", "with enter-to-send off, Enter adds a new line");
    await box.type("line two");
    await box.press("Control+Enter");
    await page.getByText(/Gemini: line two \(turns: 5\)/).waitFor({ timeout: 15_000 });
    const toneReq = gmock.requests.filter((r) => r.path.includes("streamGenerateContent")).at(-1)!;
    assert.match(JSON.stringify(toneReq.body.systemInstruction), /Response style chosen by the user: concise/);
    const me = await call(userCtx.request, "GET", "/api/me");
    assert.deepEqual(me.user.preferences, { fontSize: "lg", density: "compact", streamResponses: false, enterToSend: false, tone: "concise" });
    await call(userCtx.request, "PATCH", "/api/account", { preferences: { fontSize: "md", density: "comfortable", streamResponses: true, enterToSend: true, tone: "default" } });
    const badPref = await userCtx.request.patch(`${BASE}/api/account`, { data: { preferences: { role: "admin" } }, headers: { "x-csrf-token": await csrf(userCtx.request), origin: BASE } });
    assert.equal(badPref.status(), 400, "unknown preference keys are rejected");
    await page.reload();
    ok("settings window: font size, density, tone, enter-to-send and streaming apply, persist, and reach the model");

    // --- Assistant icon upload (admin) is validated and served safely ---
    const evil = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64");
    const rejected = await admin.request.put(`${BASE}/api/admin/brand`, { data: { mime: "image/svg+xml", data: evil }, headers: { "x-csrf-token": await csrf(admin.request), origin: BASE } });
    assert.equal(rejected.status(), 415);
    const forbiddenForUser = await userCtx.request.put(`${BASE}/api/admin/brand`, { data: { mime: "image/svg+xml", data: evil }, headers: { "x-csrf-token": await csrf(userCtx.request), origin: BASE } });
    assert.equal(forbiddenForUser.status(), 403);
    const good = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#6d4cff"/></svg>').toString("base64");
    const up = await call(admin.request, "PUT", "/api/admin/brand", { mime: "image/svg+xml", data: good });
    assert.match(up.assistantIcon, /^\/api\/brand\/icon\?v=/);
    const served = await userCtx.request.get(`${BASE}${up.assistantIcon}`);
    assert.equal(served.headers()["content-type"], "image/svg+xml");
    assert.match(served.headers()["content-security-policy"] ?? "", /sandbox/);
    await page.reload();
    await page.locator(`img[src="${up.assistantIcon}"]`).first().waitFor();
    const reset = await call(admin.request, "DELETE", "/api/admin/brand");
    assert.equal(reset.assistantIcon, null);
    ok("admin assistant icon: unsafe SVG rejected, users can't change it, uploaded icon is shown and served sandboxed, reset restores the emblem");

    const gBefore = gmock.requests.length;
    await box.fill("QUOTA-TEST please");
    await box.press("Enter");
    await page.getByText(/usage limit has been reached/).waitFor({ timeout: 15_000 });
    const gAfter = gmock.requests.slice(gBefore).filter((r) => r.path.includes("streamGenerateContent"));
    assert.equal(gAfter.length, 1, "no automatic retry");
    assert.ok(gAfter.every((r) => r.path.includes("gemini-3.5-flash-lite")), "never switches to another model");
    assert.equal(mock.requests.filter((r) => JSON.stringify(r.body ?? "").includes("QUOTA-TEST")).length, 0, "never falls back to another provider");
    const gStored = await call(userCtx.request, "GET", `/api/conversations/${gConv}`);
    assert.equal(gStored.messages.at(-1).error_code, "provider_quota_exceeded");
    ok("Gemini free-tier quota exhaustion shows a clear usage-limit message; no retry, no model or provider switch");

    // --- File upload & document analysis (back in the first conversation, on the E2E mock model) ---
    await page.goto(`${BASE}/chat/${convId}`);
    await page.waitForLoadState("networkidle");
    await page.locator("header select").first().selectOption({ label: `${model.display_name} · E2E mock` });
    await page.locator("input[type=file]").setInputFiles({ name: "sales.csv", mimeType: "text/csv", buffer: Buffer.from("region,amount\nnorth,10\nsouth,30\n") });
    // Wait until the upload has finished (the chip gains a remove button); sending is blocked while uploading.
    await page.getByRole("button", { name: /: sales\.csv$/ }).waitFor();
    await box.fill("What is the average amount?");
    await box.press("Enter");
    await page.getByText("Echo: What is the average amount?").waitFor({ timeout: 15_000 });
    const sent = JSON.stringify(mock.requests.at(-1)!.body);
    assert.match(sent, /data_file name=\\"sales.csv\\"/);
    assert.match(sent, /\\"mean\\": 20/);
    const exe = await userCtx.request.post(`${BASE}/api/files`, {
      multipart: { file: { name: "evil.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ\x90\x00") } },
      headers: { "x-csrf-token": await csrf(userCtx.request), origin: BASE },
    });
    assert.equal(exe.status(), 415);
    ok("CSV upload is profiled and sent fenced to the model; executable upload is rejected");

    // --- Isolation between users ---
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await login(otherPage, ADMIN_EMAIL!, ADMIN_PASSWORD!);
    await otherPage.waitForURL(/\/chat/);
    const peek = await other.request.get(`${BASE}/api/conversations/${convId}`);
    assert.equal(peek.status(), 404);
    ok("another account (even an admin) cannot read the user's conversation");

    // --- Language switch → RTL ---
    await call(userCtx.request, "PATCH", "/api/account", { locale: "ar" });
    await page.reload();
    assert.equal(await page.getAttribute("html", "dir"), "rtl");
    assert.equal(await page.getAttribute("html", "lang"), "ar");
    await call(userCtx.request, "PATCH", "/api/account", { locale: "en" });
    ok("switching language to Arabic flips the whole UI to RTL");

    // --- Usage accounting visible to admin ---
    const usage = await call(admin.request, "GET", "/api/admin/usage");
    assert.ok(usage.byModel.some((m: { model: string; requests: number }) => m.model === model.display_name && m.requests >= 2));
    ok("usage and estimated cost are recorded per model");

    // --- Data export & account deletion ---
    const exp = await userCtx.request.get(`${BASE}/api/account/export`);
    assert.equal(exp.status(), 200);
    const data = await exp.json();
    assert.ok(JSON.stringify(data).includes("Renamed by e2e"));
    await call(userCtx.request, "POST", "/api/account/delete", { password, confirmEmail: email });
    const after = await userCtx.request.get(`${BASE}/api/me`);
    assert.equal(after.status(), 401);
    ok("user exports all data, then deletes the account (session revoked)");

    assert.deepEqual(errors, [], "browser console errors");
    ok("no browser console errors");
    console.log(`\nE2E passed (${step} checks).`);
  } finally {
    if (providerId) await call(admin.request, "DELETE", `/api/admin/providers/${providerId}`).catch(() => {});
    if (geminiProviderId) await call(admin.request, "DELETE", `/api/admin/providers/${geminiProviderId}`).catch(() => {});
    await browser.close();
    await mock.close();
    await gmock.close();
  }
}

main().catch((e) => {
  console.error("\nE2E FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
