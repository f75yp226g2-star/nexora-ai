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
import { startMockGemini, TINY_PNG } from "./mock-gemini";
import { FAKE_MIC } from "./fake-mic";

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

/** Choose a chat model through the header's model picker popover (name + provider, like the old select). */
/** Header "•••" menu → model row → pick the exact model; the menu closes. */
async function pickModel(page: Page, name: string, provider: string) {
  await page.getByTestId("chat-options").click();
  await page.getByRole("menuitem", { name: /^Model: / }).click();
  const item = page.getByRole("menuitemradio").filter({ has: page.getByText(name, { exact: true }) }).filter({ has: page.getByText(provider, { exact: true }) });
  await item.click();
  await page.locator("[data-testid=chat-options][aria-expanded=false]").waitFor();
}

/** Poll an attribute until it has the wanted value (states change faster than events can be awaited). */
async function waitAttr(page: Page, selector: string, attr: string, want: string | RegExp, timeout = 10_000) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.locator(selector).first().getAttribute(attr).catch(() => null);
    if (v !== null && (typeof want === "string" ? v === want : want.test(v))) return v;
    if (Date.now() - t0 > timeout) throw new Error(`${selector}[${attr}] stayed ${v}, expected ${want}`);
    await page.waitForTimeout(50);
  }
}

async function main() {
  const mock = await startMockOpenAI(0, "e2e-key");
  const gmock = await startMockGemini(0, "gemini-e2e-key");
  let geminiProviderId: string | null = null;
  // A fake microphone (a test tone) so voice input can be exercised end to end.
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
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
    // The safety-block step expects one 422 from /api/images; any other console error fails the run.
    let expected422 = 1;
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      if (expected422 > 0 && /status of 422/.test(m.text())) return void expected422--;
      if (/e2e-diagnostics-probe/.test(m.text())) return; // logged on purpose for the feedback diagnostics test
      errors.push(m.text());
    });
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
    await pickModel(page, model.display_name, "E2E mock");
    // "•••" menu: the temporary-chat switch works (on → note shown, off → note gone).
    await page.getByTestId("chat-options").click();
    await page.getByRole("menuitemcheckbox", { name: "Temporary chat", checked: false }).click();
    await page.getByTestId("temporary-note").waitFor();
    await page.getByTestId("chat-options").click();
    await page.getByRole("menuitemcheckbox", { name: "Temporary chat", checked: true }).click();
    await page.getByTestId("temporary-note").waitFor({ state: "detached" });
    const box = page.locator("textarea").first();
    await box.fill("Explain **RTL** layouts");
    await box.press("Enter");
    await page.getByText("Echo: Explain").waitFor({ timeout: 15_000 });
    await page.waitForURL(/\/chat\/[0-9a-f-]{36}/);
    const convId = new URL(page.url()).pathname.split("/").pop()!;
    const lastReq = mock.requests.at(-1)!;
    assert.equal(lastReq.auth, "Bearer e2e-key");
    ok("user chats; reply streams from the configured provider and the conversation gets a URL");

    // --- Persistence, rename, search, export ---
    await page.reload();
    await page.getByText("Echo: Explain").waitFor();
    await call(userCtx.request, "PATCH", `/api/conversations/${convId}`, { title: "Renamed by e2e" });
    const found = await call(userCtx.request, "GET", `/api/conversations?q=${encodeURIComponent("Renamed by")}`);
    assert.equal(found.conversations[0]?.id, convId);
    // The "•••" menu offers the downloads for a saved conversation, and the Markdown one really downloads.
    await page.getByTestId("chat-options").click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Download as Markdown" }).click()]);
    assert.match(dl.suggestedFilename(), /\.md$/);
    const md = await userCtx.request.get(`${BASE}/api/conversations/${convId}/export?format=md`);
    assert.equal(md.status(), 200);
    assert.match(await md.text(), /Echo: Explain/);
    const docx = await userCtx.request.get(`${BASE}/api/conversations/${convId}/export?format=docx`);
    assert.equal(docx.status(), 200);
    assert.equal((await docx.body()).subarray(0, 2).toString(), "PK");
    // New chat must win over a slow conversation load (a phone on a slow network): the late
    // response may not pull the old chat back.
    const slowConv = `**/api/conversations/${convId}`;
    await page.route(slowConv, async (r) => {
      await new Promise((res) => setTimeout(res, 1500));
      await r.continue().catch(() => {});
    });
    await page.goto(`${BASE}/chat/${convId}`);
    await page.getByTestId("chat-header").getByRole("button", { name: "New chat" }).click();
    await page.waitForTimeout(2300);
    assert.equal(new URL(page.url()).pathname, "/chat", "New chat keeps the URL on /chat");
    assert.equal(await page.getByText("Echo: Explain").count(), 0, "the old conversation did not come back");
    await page.unroute(slowConv);
    // Drawer search button: searching filters the history, closing clears it.
    await page.getByTestId("sidebar-search").click();
    await page.getByRole("searchbox", { name: "Search chats" }).fill("Renamed by");
    await page.locator("aside").getByText("Renamed by e2e").waitFor();
    await page.keyboard.press("Escape");
    await page.getByTestId("sidebar-search").waitFor();
    ok("history persists, rename + search work, Markdown and DOCX export work; New chat beats a slow load");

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
    await pickModel(page, gModel.display_name, "E2E Gemini");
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
    assert.match(sysText, /VEXORA AI/);
    assert.match(sysText, /Yazan Mohammad Abu Raad/);
    assert.match(sysText, /يزن محمد أبو رعد/);
    assert.equal(await page.getByTestId("assistant-message").locator(".assistant-emblem, img").count(), 0, "assistant replies are flat: no avatar next to them");
    const gConv = new URL(page.url()).pathname.split("/").pop()!;
    await page.reload();
    await page.getByText("Gemini: שלום, מה השם שלי? (turns: 3)").waitFor();
    ok("Gemini (official SDK) streams replies in Arabic and Hebrew, with full conversation history, and history persists");

    // --- Settings window: appearance, chat behaviour (tone, enter-to-send, streaming) ---
    // The account button (initials) opens the full-screen settings sheet.
    await page.getByTestId("account-button").click();
    const dlg = page.getByTestId("settings-sheet");
    await dlg.getByRole("heading", { name: "Settings" }).waitFor();
    for (const row of ["General", "Personalization", "Voice", "Safety & wellbeing", "Security & login", "Storage", "Data controls"]) {
      await dlg.getByRole("button", { name: row, exact: true }).waitFor();
    }
    await dlg.getByTestId("sign-out").waitFor();
    // Pages that only show information or device data still work.
    await dlg.getByRole("button", { name: "About VEXORA AI" }).click();
    await dlg.getByText("Ctrl/⌘ + Shift + O").waitFor();
    await dlg.getByRole("button", { name: "Back" }).click();
    await dlg.getByRole("button", { name: "Storage", exact: true }).click();
    await page.evaluate(() => localStorage.setItem("nexora_e2e_probe", "x".repeat(4000)));
    await dlg.getByRole("button", { name: "Back" }).click();
    await dlg.getByRole("button", { name: "Storage", exact: true }).click();
    await dlg.getByRole("button", { name: "Clear data on this device" }).click();
    await dlg.getByText("Data on this device was cleared.").waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("nexora_e2e_probe")), null, "Storage → Clear really clears this device's data");
    await dlg.getByRole("button", { name: "Back" }).click();
    await dlg.getByRole("button", { name: "Voice", exact: true }).click();
    await dlg.getByRole("radio", { name: "العربية" }).click();
    assert.equal(await page.evaluate(() => localStorage.getItem("nexora_voice_lang")), "ar", "the voice page writes what Voice Mode reads");
    await dlg.getByRole("radio", { name: "English" }).click();
    await dlg.getByRole("button", { name: "Back" }).click();
    await dlg.getByRole("button", { name: "General", exact: true }).click();
    await dlg.getByRole("radio", { name: "Large" }).click();
    await page.waitForFunction(() => document.documentElement.dataset.font === "lg");
    await dlg.getByRole("radio", { name: "Compact" }).click();
    await page.waitForFunction(() => document.documentElement.dataset.density === "compact");
    await dlg.getByRole("button", { name: "Back" }).click();
    await dlg.getByRole("button", { name: "Personalization", exact: true }).click();
    await dlg.getByLabel("Response tone").selectOption("concise");
    await dlg.getByRole("switch", { name: "Enter to send" }).click();
    await dlg.getByRole("switch", { name: "Stream responses" }).click();
    await dlg.getByText("Saved").first().waitFor();
    await page.keyboard.press("Escape"); // back to the list
    await page.keyboard.press("Escape"); // close
    await dlg.waitFor({ state: "detached" });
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
    // Replies are flat now, so the icon is checked on the new-chat screen.
    const backTo = page.url();
    const modelBefore = await page.getByTestId("chat-options").getAttribute("data-model-id");
    await page.goto(`${BASE}/chat`);
    await page.locator(`img[src="${up.assistantIcon}"]`).first().waitFor();
    await page.goto(backTo);
    await page.waitForLoadState("networkidle");
    await waitAttr(page, "[data-testid=chat-options]", "data-model-id", modelBefore ?? "");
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

    // --- Real image generation through Gemini (+ menu → Create image, intent detection, safety block) ---
    await call(admin.request, "POST", `/api/admin/providers/${geminiProviderId}/models`, {
      modelId: "gemini-2.5-flash-image", displayName: "E2E Gemini Image", kind: "image", enabled: true,
    });
    await page.goto(`${BASE}/chat`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Add files and tools" }).click();
    await page.getByRole("menuitemcheckbox", { name: /Create image/ }).click();
    await page.getByRole("button", { name: "Turn off: Create image" }).waitFor();
    await box.fill("a lighthouse at dusk");
    await box.press("Enter");
    const genImg = page.locator("figure img").first();
    await genImg.waitFor({ timeout: 20_000 });
    await page.getByText("Here is: a lighthouse at dusk").waitFor();
    assert.ok(await page.locator("figure").first().getByRole("button", { name: /^Download:/ }).isVisible());
    assert.ok(await page.locator("figure").first().getByRole("button", { name: /^Share:/ }).isVisible());
    const imgSrc = (await genImg.getAttribute("src"))!;
    const imgRes = await userCtx.request.get(`${BASE}${imgSrc}?download=1`);
    assert.equal(imgRes.headers()["content-type"], "image/png");
    assert.match(imgRes.headers()["content-disposition"] ?? "", /^attachment/);
    const imgReq = gmock.requests.filter((r) => r.path.includes("gemini-2.5-flash-image:generateContent"));
    assert.equal(imgReq.length, 1, "one real generateContent call to the image model");
    assert.deepEqual(imgReq[0].body.generationConfig.responseModalities, ["IMAGE", "TEXT"]);
    await box.fill("BLOCK-TEST something");
    await box.press("Enter");
    await page.getByText(/blocked this image request/).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "Turn off: Create image" }).click();
    await page.getByRole("button", { name: "New chat" }).first().click().catch(() => {});
    await page.goto(`${BASE}/chat`);
    await page.waitForLoadState("networkidle");
    await box.fill("Draw a red balloon");
    await box.press("Enter");
    await page.getByText("Here is: Draw a red balloon").waitFor({ timeout: 20_000 });
    ok("image generation calls the real Gemini image endpoint, renders inline with download/share, reports safety blocks, and detects 'draw …' requests");

    // --- File upload & document analysis (back in the first conversation, on the E2E mock model) ---
    await page.goto(`${BASE}/chat/${convId}`);
    await page.waitForLoadState("networkidle");
    await pickModel(page, model.display_name, "E2E mock");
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

    // --- Feedback on a reply ---
    await page.getByRole("button", { name: "Good response" }).last().click();
    await page.getByText("Thanks for your feedback").waitFor();
    const withFb = await call(userCtx.request, "GET", `/api/conversations/${convId}`);
    assert.ok(Object.values(withFb.feedback).includes(1), "thumbs-up is stored");
    const userMsgId = withFb.messages.find((m: { role: string }) => m.role === "user").id;
    const badFb = await userCtx.request.post(`${BASE}/api/messages/${userMsgId}/feedback`, { data: { rating: 1 }, headers: { "x-csrf-token": await csrf(userCtx.request), origin: BASE } });
    assert.equal(badFb.status(), 400, "only assistant replies can be rated");
    ok("thumbs-up feedback is saved and shown; user messages cannot be rated");

    // --- Flat assistant replies + Feedback / Report issue ---
    const reply = page.getByTestId("assistant-message").last();
    assert.equal(await reply.locator(".prose-nx").first().getAttribute("dir"), "auto", "reply text is dir=auto");
    const look = await reply.evaluate((el) => {
      const cs = getComputedStyle(el);
      const main = document.querySelector("main")!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { bg: cs.backgroundColor, border: cs.borderTopWidth, text: (el as HTMLElement).innerText, width: r.width, mainWidth: main.width };
    });
    assert.ok(look.bg === "rgba(0, 0, 0, 0)" || look.bg === "transparent", `reply has no card background (${look.bg})`);
    assert.equal(look.border, "0px", "reply has no border");
    assert.ok(!look.text.includes(model.display_name), "no model label above the reply");
    assert.ok(look.width > look.mainWidth * 0.5, "reply text uses the full column width");
    await page.evaluate(() => console.error("e2e-diagnostics-probe"));
    await reply.getByRole("button", { name: "More" }).click();
    await reply.getByText(`Answered by ${model.display_name}`).waitFor();
    await reply.getByRole("menuitem", { name: "Feedback / Report issue" }).click();
    const sheet = page.getByTestId("feedback-sheet");
    await sheet.getByRole("radio", { name: "Response quality", checked: true }).waitFor();
    await sheet.getByRole("textbox").fill("Reply cut off on iPhone");
    await sheet.getByRole("button", { name: "Streaming" }).click();
    await sheet.getByText("Diagnostic details").click();
    const diagText = await sheet.getByTestId("feedback-diagnostics").innerText();
    assert.ok(diagText.includes(`/chat/${convId}`) && diagText.includes("e2e-diagnostics-probe"), "diagnostics show route and captured console error");
    await sheet.getByRole("button", { name: "Send report" }).click();
    await sheet.getByTestId("feedback-done").waitFor();
    await sheet.getByText("Thanks — your report was sent").waitFor();
    await sheet.getByRole("button", { name: "Close" }).last().click();
    await sheet.waitFor({ state: "detached" });
    // From the drawer, with diagnostics switched off.
    await page.getByTestId("sidebar-feedback").click();
    await sheet.getByRole("radio", { name: "Bug report", checked: true }).waitFor();
    await sheet.getByRole("radio", { name: "UI/UX feedback" }).click();
    await sheet.getByRole("textbox").fill("Drawer feedback without diagnostics");
    await sheet.getByTestId("feedback-diagnostics-toggle").click();
    assert.equal(await sheet.getByTestId("feedback-diagnostics-toggle").getAttribute("aria-checked"), "false");
    await sheet.getByRole("button", { name: "Send report" }).click();
    await sheet.getByTestId("feedback-done").waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    const fbList = (await call(admin.request, "GET", "/api/admin/feedback")).feedback as { category: string; comment: string; tags: string[]; diagnostics: Record<string, unknown> | null; message_id: string | null; conversation_id: string | null }[];
    const fromMsg = fbList.find((f) => f.comment === "Reply cut off on iPhone")!;
    assert.equal(fromMsg.category, "response");
    assert.deepEqual(fromMsg.tags, ["streaming"]);
    assert.equal(fromMsg.conversation_id, convId);
    assert.ok(fromMsg.message_id, "linked to the reply");
    assert.ok(JSON.stringify(fromMsg.diagnostics).includes("e2e-diagnostics-probe"));
    const fromDrawer = fbList.find((f) => f.comment === "Drawer feedback without diagnostics")!;
    assert.equal(fromDrawer.category, "ux");
    assert.equal(fromDrawer.diagnostics, null, "diagnostics toggle off → nothing attached");
    const notStaff = await userCtx.request.get(`${BASE}/api/admin/feedback`);
    assert.equal(notStaff.status(), 403, "users cannot list feedback");
    ok("assistant replies are flat (no card/avatar/label, dir=auto); Feedback sheet works from the reply menu and the drawer, with diagnostics toggle; admin sees reports");

    // --- Image uploads: phone screenshot works; oversized/unreadable images get the real reason ---
    await page.locator("input[type=file]").setInputFiles({ name: "IMG_1374.png", mimeType: "image/png", buffer: Buffer.from(TINY_PNG, "base64") });
    await page.getByRole("button", { name: /: IMG_1374\.png$/ }).waitFor();
    await page.getByRole("button", { name: /: IMG_1374\.png$/ }).click();
    const fakeBig = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(6 * 1024 * 1024, 7)]);
    await page.locator("input[type=file]").setInputFiles({ name: "IMG_big.png", mimeType: "image/png", buffer: fakeBig });
    await page.getByText(/IMG_big\.png: This image is larger than 5 MB/).waitFor({ timeout: 15_000 });
    const bigRes = await userCtx.request.post(`${BASE}/api/files`, {
      multipart: { file: { name: "IMG_big.png", mimeType: "image/png", buffer: fakeBig } },
      headers: { "x-csrf-token": await csrf(userCtx.request), origin: BASE },
    });
    assert.equal(bigRes.status(), 413);
    assert.equal((await bigRes.json()).error, "image_too_large");
    const heic = await userCtx.request.post(`${BASE}/api/files`, {
      multipart: { file: { name: "IMG_2.HEIC", mimeType: "image/heic", buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(64)]) } },
      headers: { "x-csrf-token": await csrf(userCtx.request), origin: BASE },
    });
    assert.equal((await heic.json()).error, "heic_unsupported");
    await page.getByRole("button", { name: "Dismiss" }).first().click().catch(() => {});
    ok("PNG screenshot uploads; oversized and HEIC images return specific, translated reasons instead of a generic error");

    // --- Microphone: explicit states, fallback recorder → /api/transcribe, no stuck "Listening…" ---
    await userCtx.grantPermissions(["microphone"], { origin: BASE });
    const micPage = async (init: string) => {
      const mp = await userCtx.newPage();
      mp.on("pageerror", (e) => errors.push(e.message));
      await mp.addInitScript(init);
      await mp.goto(`${BASE}/chat`);
      await mp.waitForLoadState("networkidle");
      await pickModel(mp, model.display_name, "E2E mock");
      return mp;
    };
    const micState = (mp: Page) => mp.getByRole("button", { name: /^(Voice input|Stop listening|Transcribing…)$/ }).getAttribute("data-mic-state");
    const waitMic = async (mp: Page, want: string, timeout = 8000, label = "") => {
      const t0 = Date.now();
      while ((await micState(mp)) !== want) {
        if (Date.now() - t0 > timeout) throw new Error(`mic state stayed ${await micState(mp)}, expected ${want} [${label}] (${mp.url()}, textarea: ${JSON.stringify(await mp.locator("textarea").first().inputValue())})`);
        await mp.waitForTimeout(100);
      }
    };
    // 1) No Web Speech API (like some iOS Safari / WebViews): MediaRecorder + server transcription.
    const NO_SPEECH = "delete window.SpeechRecognition; delete window.webkitSpeechRecognition; window.__gum = 0; const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (c) => { window.__gum++; return g(c); };";
    const rp = await micPage(NO_SPEECH);
    const micBtn = rp.getByRole("button", { name: "Voice input" });
    await micBtn.dblclick(); // double tap: the lock allows a single start()
    await waitMic(rp, "listening", 8000, "w1");
    assert.equal(await rp.evaluate(() => (window as unknown as { __gum: number }).__gum), 1, "concurrent start() calls are blocked");
    assert.equal(await rp.locator(".mic-ring").count(), 1, "pulsing ring only while listening");
    await rp.waitForTimeout(1600);
    const before = mock.requests.length;
    await rp.getByRole("button", { name: "Stop listening" }).click();
    await waitMic(rp, "idle", 15_000, "w2");
    assert.equal(await rp.locator("textarea").first().inputValue(), "voice transcript ok");
    assert.equal(await rp.locator(".mic-ring").count(), 0);
    const stt = mock.requests.slice(before).find((r) => r.path === "/v1/audio/transcriptions");
    assert.ok(stt, "recording was sent to the provider's /audio/transcriptions");
    assert.deepEqual([(stt!.body as { model: string }).model, (stt!.body as { file: boolean }).file, (stt!.body as { language: string }).language], ["whisper-1", true, "en"]);
    await rp.close();
    // 2) Permission denied: red error state with a clear reason, then back to idle by itself.
    const dp = await micPage(NO_SPEECH + " navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));");
    await dp.getByRole("button", { name: "Voice input" }).click();
    await waitMic(dp, "error", 3000, "w3");
    assert.equal(await dp.locator(".mic-btn.is-error").count(), 1);
    await dp.getByText(/Microphone access is blocked/).waitFor();
    await waitMic(dp, "idle", 3000, "w4");
    assert.equal(await dp.locator(".mic-btn.is-error").count(), 0, "error class removed after 1.8 s");
    await dp.close();
    // 3) A speech engine that never fires onend (iOS Safari bug) cannot leave the button stuck.
    const STUCK = "window.SpeechRecognition = class { start() { setTimeout(() => this.onstart && this.onstart(), 50); } stop() {} abort() {} };";
    const sp = await micPage(STUCK);
    await sp.getByRole("button", { name: "Voice input" }).click();
    await waitMic(sp, "listening", 8000, "w5");
    await sp.waitForTimeout(600); // taps within 400 ms of starting count as a double tap
    await sp.getByRole("button", { name: "Stop listening" }).click();
    await waitMic(sp, "idle", 3000, "w6");
    // 4) onerror without onend (no-speech): error, then idle — never stuck red.
    await sp.evaluate(() => {
      (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = class {
        onerror?: (e: { error: string }) => void;
        start() { setTimeout(() => this.onerror?.({ error: "no-speech" }), 100); }
        stop() {}
        abort() {}
      };
    });
    await sp.getByRole("button", { name: "Voice input" }).click();
    await waitMic(sp, "error", 3000, "w7");
    await waitMic(sp, "idle", 3000, "w8");
    await sp.close();
    // 5) The endpoint validates what it receives.
    const notAudio = await userCtx.request.post(`${BASE}/api/transcribe`, {
      headers: { "x-csrf-token": await csrf(userCtx.request), origin: BASE },
      multipart: { audio: { name: "speech.webm", mimeType: "audio/webm", buffer: Buffer.from("this is not audio at all") } },
    });
    assert.equal(notAudio.status(), 415);
    assert.equal((await notAudio.json()).error, "audio_unsupported");
    ok("microphone: recorder fallback transcribes via /api/transcribe; lock blocks double start; denied permission and stuck/erroring speech engines reset to idle after a 1.8 s error state");

    // --- Avatar: first letter of the registered name by default; custom picture overrides it ---
    await call(userCtx.request, "PATCH", "/api/account", { displayName: "zara e2e" });
    const ap = await userCtx.newPage();
    ap.on("pageerror", (e) => errors.push(e.message));
    await ap.goto(`${BASE}/chat`);
    await ap.waitForLoadState("networkidle");
    const initial = ap.getByTestId("account-button").locator("[data-avatar=initial]");
    assert.equal(await initial.textContent(), "ZE", "initials of the registered name on the account button");
    assert.match((await initial.getAttribute("style")) ?? "", /background/, "coloured circle");
    assert.equal(await ap.locator("[data-avatar=guest]").count(), 0, "signed-in users never see the guest icon");
    await ap.getByTestId("account-button").click();
    const sd = ap.getByTestId("settings-sheet");
    await sd.getByTestId("settings-profile").click();
    await sd.getByTestId("avatar-field").waitFor();
    await sd.getByLabel("Upload photo").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: Buffer.from(TINY_PNG, "base64") });
    await sd.getByRole("button", { name: "Change photo" }).waitFor({ timeout: 10_000 });
    await ap.waitForFunction(() => document.querySelectorAll("img[data-avatar=image]").length >= 2); // settings + sidebar, without reload
    const src = await ap.locator("img[data-avatar=image]").first().getAttribute("src");
    assert.match(src ?? "", /^\/api\/account\/avatar\?v=/);
    const pic = await userCtx.request.get(`${BASE}${src}`);
    assert.equal(pic.status(), 200);
    assert.match(pic.headers()["content-type"] ?? "", /^image\/(webp|jpeg)$/, "re-encoded in the browser (EXIF dropped)");
    assert.match(pic.headers()["content-security-policy"] ?? "", /sandbox/);
    assert.equal(pic.headers()["x-content-type-options"], "nosniff");
    await ap.reload();
    await ap.locator("img[data-avatar=image]").first().waitFor();
    await ap.getByTestId("account-button").click();
    await sd.getByTestId("settings-profile").click();
    await sd.getByRole("button", { name: "Remove photo" }).click();
    await sd.getByRole("button", { name: "Upload photo" }).waitFor();
    await ap.waitForFunction(() => document.querySelectorAll("img[data-avatar=image]").length === 0);
    assert.equal(await ap.getByTestId("account-button").locator("[data-avatar=initial]").textContent(), "ZE");
    assert.equal((await userCtx.request.get(`${BASE}/api/account/avatar`)).status(), 404);
    const svg = await userCtx.request.put(`${BASE}/api/account/avatar`, {
      headers: { "x-csrf-token": await csrf(userCtx.request), origin: BASE },
      multipart: { avatar: { name: "x.png", mimeType: "image/png", buffer: Buffer.from("<svg onload=alert(1)>") } },
    });
    assert.equal(svg.status(), 415);
    assert.equal((await svg.json()).error, "avatar_invalid");
    await ap.close();
    ok("avatar: coloured initial by default, upload overrides it everywhere at once, survives reload, remove restores the initial; SVG/HTML rejected");

    // --- Voice Mode (turn-based): VAD → /api/voice/turn → STT + chat + speech; mute, interrupt, cleanup ---
    const vcfg = await call(userCtx.request, "GET", "/api/voice/config");
    assert.deepEqual([vcfg.mode, vcfg.tts, vcfg.defaultVoice], ["turn", "server", "Kore"], "the Gemini key gives the assistant an AI voice with no extra setup");
    assert.ok(vcfg.voices.includes("Puck"));
    const vp = await userCtx.newPage();
    vp.on("pageerror", (e) => errors.push(e.message));
    await vp.addInitScript(FAKE_MIC);
    await vp.goto(`${BASE}/chat`);
    await vp.waitForLoadState("networkidle");
    await pickModel(vp, model.display_name, "E2E mock");
    await vp.getByTestId("voice-mode-open").dblclick(); // double tap opens one session
    const VM = "[data-testid=voice-mode]";
    await waitAttr(vp, VM, "data-state", "listening");
    assert.equal(await vp.evaluate(() => (window as unknown as { __gum: number }).__gum), 1, "one microphone request");
    assert.equal(await vp.getByTestId("voice-transport").textContent(), "AI voice");
    await vp.waitForTimeout(600); // noise calibration
    const vBefore = mock.requests.length;
    const gvBefore = gmock.requests.length;
    // Remember whether "Preparing voice…" was shown while the speech was being made.
    await vp.evaluate((sel) => {
      const el = document.querySelector(sel)!;
      new MutationObserver(() => {
        if (el.getAttribute("data-preparing") === "true") (window as unknown as { __prep: boolean }).__prep = true;
      }).observe(el, { attributes: true, attributeFilter: ["data-preparing"] });
    }, VM);
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(true));
    await waitAttr(vp, VM, "data-level", /^(0\.[1-9]|1)/, 3000); // orb follows the real input level
    await vp.waitForTimeout(1200);
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(false));
    await waitAttr(vp, VM, "data-state", /thinking|speaking/, 5000);
    await vp.locator(`${VM} [data-role=user]`).getByText("voice transcript ok").waitFor({ timeout: 10_000 });
    await vp.locator(`${VM} [data-role=assistant]`).getByText("Echo: voice transcript ok").waitFor({ timeout: 10_000 });
    const vReqs = mock.requests.slice(vBefore);
    assert.ok(vReqs.some((r) => r.path === "/v1/audio/transcriptions"), "speech was transcribed on the server");
    const vChat = vReqs.find((r) => r.path === "/v1/chat/completions")?.body as { messages: { role: string; content: string }[] } | undefined;
    assert.ok(vChat, "the transcript went through the normal chat pipeline");
    assert.match(vChat!.messages.find((m) => m.role === "system")!.content, /Voice mode[\s\S]*Speak English/, "concise spoken-style instructions");
    await vp.waitForURL(/\/chat\/[0-9a-f-]{36}/);
    await waitAttr(vp, VM, "data-playing", /^[1-9]/, 15_000); // the AI voice is playing
    assert.equal(await vp.locator(VM).getAttribute("data-output"), "server", "the reply is played with the AI voice, not the device's");
    assert.ok(await vp.evaluate(() => (window as unknown as { __prep?: boolean }).__prep), "a 'Preparing voice' status was shown while the speech was made");
    const ttsReqs = gmock.requests.slice(gvBefore).filter((r) => /tts:generateContent/.test(r.path));
    assert.equal(ttsReqs.length, 1, "one speech request per reply (the free tier allows few per minute)");
    assert.match(ttsReqs[0].path, /gemini-2\.5-flash-preview-tts/, "a Flash TTS model, never the paid-only Pro one");
    assert.match(JSON.stringify(ttsReqs[0].body), /Echo: voice transcript ok/);
    assert.equal(ttsReqs[0].body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Kore");
    await waitAttr(vp, VM, "data-state", "listening", 20_000); // back to listening after the reply is spoken
    // The speech model answers without audio: one retry, then a clear warning with a reference, and the text stays.
    gmock.ttsNoAudio = true;
    const gnBefore = gmock.requests.length;
    await vp.waitForTimeout(400);
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(true));
    await vp.waitForTimeout(1100);
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(false));
    await waitAttr(vp, "[data-testid=voice-warning]", "data-code", "tts_no_audio", 15_000);
    assert.match((await vp.getByTestId("voice-warning").textContent())!, /\(ref [A-Z0-9]{6,}\)/, "the warning names the logged error");
    assert.equal(gmock.requests.slice(gnBefore).filter((r) => /tts:generateContent/.test(r.path)).length, 2, "one retry, no more");
    await waitAttr(vp, VM, "data-state", "listening", 20_000);
    gmock.ttsNoAudio = false;
    // Free-tier speech quota used up: clear warning, the device voice takes over, the chat goes on.
    gmock.ttsQuota = true;
    await vp.waitForTimeout(400);
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(true));
    await vp.waitForTimeout(1100);
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(false));
    await vp.getByTestId("voice-warning").getByText(/usage limit has been reached/).waitFor({ timeout: 15_000 });
    assert.match((await vp.getByTestId("voice-warning").textContent())!, /\(ref [A-Z0-9]{6,}\)/);
    await waitAttr(vp, VM, "data-state", "listening", 20_000);
    assert.equal((await call(userCtx.request, "GET", "/api/voice/config")).tts, "browser", "no failing speech request on every turn while the quota is out");
    gmock.ttsQuota = false;
    // Mute: speaking is ignored.
    await vp.getByRole("button", { name: "Mute microphone" }).click();
    await vp.getByTestId("voice-state-label").getByText("Microphone muted").waitFor();
    const mBefore = mock.requests.length;
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(true));
    await vp.waitForTimeout(1300);
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(false));
    await vp.waitForTimeout(1200);
    assert.equal(mock.requests.length, mBefore, "nothing sent while muted");
    await vp.getByRole("button", { name: "Unmute microphone" }).click();
    // Interrupt: a new turn is cut off by the button and the session goes straight back to listening.
    // (The mock answers instantly, so this one request is held back to have something to interrupt.)
    let heldTurn = false;
    await vp.route("**/api/voice/turn", async (r) => {
      heldTurn = true;
      await new Promise((res) => setTimeout(res, 4000));
      await r.continue().catch(() => {});
    });
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(true));
    await vp.waitForTimeout(1000);
    await vp.evaluate(() => (window as unknown as { __talk: (on: boolean) => void }).__talk(false));
    await waitAttr(vp, VM, "data-state", /thinking|speaking/, 5000);
    await vp.getByRole("button", { name: "Interrupt" }).click();
    await waitAttr(vp, VM, "data-state", "listening", 2000);
    assert.ok(heldTurn);
    await vp.unroute("**/api/voice/turn");
    // End: modal closes, every microphone track is stopped, and the turns are in the chat.
    await vp.getByRole("button", { name: "End voice mode" }).click();
    await vp.locator(VM).waitFor({ state: "detached" });
    assert.ok(await vp.evaluate(() => (window as unknown as { __micTracks: MediaStreamTrack[] }).__micTracks.every((t) => t.readyState === "ended")), "microphone released");
    await vp.getByText("Echo: voice transcript ok").first().waitFor();
    await vp.reload();
    await vp.getByText("Echo: voice transcript ok").first().waitFor({ timeout: 10_000 });
    await vp.close();
    // Denied microphone: red error for 1.8 s, then idle — never stuck.
    const vd = await userCtx.newPage();
    vd.on("pageerror", (e) => errors.push(e.message));
    await vd.addInitScript("navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));");
    await vd.goto(`${BASE}/chat`);
    await vd.waitForLoadState("networkidle");
    await vd.getByTestId("voice-mode-open").click();
    await waitAttr(vd, VM, "data-state", "error", 5000);
    await vd.locator(VM).getByRole("alert").getByText(/Microphone access is blocked/).waitFor();
    const tErr = Date.now();
    await waitAttr(vd, VM, "data-state", "idle", 4000);
    assert.ok(Date.now() - tErr > 1200, "error stays visible ~1.8 s");
    await vd.getByRole("button", { name: "End voice mode" }).click();
    await vd.close();
    ok("voice mode: VAD detects speech, server transcribes + answers in the same chat with spoken-style rules; live level drives the orb; mute, interrupt and end work; mic released; denied mic resets from error");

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

    // --- Welcome gate, editions and guest access ---
    const anon = await browser.newContext();
    const gate = await anon.newPage();
    gate.on("pageerror", (e) => errors.push(e.message));
    await gate.goto(`${BASE}/chat`);
    await gate.waitForURL(`${BASE}/`);
    await gate.getByRole("link", { name: "Sign in" }).waitFor();
    await gate.getByRole("link", { name: "Create account" }).waitFor();
    const editionsBefore = await call(admin.request, "GET", "/api/admin/editions");
    await call(admin.request, "PUT", "/api/admin/editions", { ...editionsBefore.map, "6.5": gModel.id, "6": null });
    await gate.reload();
    await gate.getByRole("radio", { name: "VEXORA 6", exact: true }).click();
    await gate.getByText(/VEXORA 6 · Uses the default model/).waitFor();
    await gate.getByRole("radio", { name: "VEXORA 6.5", exact: true }).click();
    await gate.getByText(`VEXORA 6.5 · Runs on ${gModel.display_name}`).waitFor();
    await gate.getByRole("button", { name: "Continue as guest" }).click();
    await gate.waitForURL(/\/chat\?edition=6\.5/);
    await gate.locator("[data-testid=chat-options][data-edition='6.5']").waitFor();
    assert.equal(await gate.getByTestId("chat-options").getAttribute("data-model-id"), gModel.id, "edition 6.5 selects its mapped model");
    // The clean header: no title text, a round menu button and the new chat · ••• pill; the model is in the menu.
    assert.equal((await gate.getByTestId("chat-header").innerText()).trim(), "", "no text in the header");
    await gate.getByTestId("chat-options").click();
    await gate.getByRole("menuitem", { name: /^Model: VEXORA 6\.5/ }).waitFor();
    await gate.keyboard.press("Escape");
    await gate.reload();
    await gate.locator("[data-testid=chat-options][data-edition='6.5']").waitFor();
    // The server resolves the edition when no explicit model is sent.
    const edRes = await anon.request.post(`${BASE}/api/chat`, {
      data: { message: "edition check", edition: "6.5", temporary: true },
      headers: { "x-csrf-token": await csrf(anon.request), origin: BASE },
    });
    const edStart = JSON.parse((await edRes.text()).split("\n")[0]);
    assert.equal(edStart.model.name, gModel.display_name);
    const guestPw = await anon.request.post(`${BASE}/api/account/password`, {
      data: { currentPassword: "x", newPassword: "Whatever-123456" },
      headers: { "x-csrf-token": await csrf(anon.request), origin: BASE },
    });
    assert.equal((await guestPw.json()).error, "guest_not_allowed");
    const guestPic = await anon.request.put(`${BASE}/api/account/avatar`, {
      headers: { "x-csrf-token": await csrf(anon.request), origin: BASE },
      multipart: { avatar: { name: "me.png", mimeType: "image/png", buffer: Buffer.from(TINY_PNG, "base64") } },
    });
    assert.equal(guestPic.status(), 403, "guests cannot set a profile picture");
    assert.equal(await gate.locator("[data-avatar=guest]").count() >= 1, true, "guests keep the guest indicator");
    const guestBox = gate.locator("textarea").first();
    await guestBox.fill("hello as a guest");
    await guestBox.press("Enter");
    await gate.getByText("Gemini: hello as a guest (turns: 1)").waitFor({ timeout: 15_000 });
    await gate.getByTestId("account-button").click();
    await gate.getByTestId("settings-sheet").getByTestId("guest-note").waitFor(); // the guest notice lives in Settings now
    assert.equal(await gate.locator("aside [data-testid=guest-note]").count(), 0, "no guest notice box in the drawer");
    await gate.getByTestId("settings-sheet").getByRole("button", { name: "Exit guest mode" }).click();
    await gate.waitForURL(`${BASE}/`);
    assert.equal((await anon.request.get(`${BASE}/api/me`)).status(), 401);
    await call(admin.request, "PUT", "/api/admin/editions", editionsBefore.map);
    await anon.close();
    ok("welcome gate → guest session with edition 6.5 (honest model badge, kept in URL/storage, resolved server-side); guest limits; exit guest deletes it");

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
