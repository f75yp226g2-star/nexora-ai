/**
 * Voice Mode end-to-end test with server speech and a Realtime (WebRTC) provider.
 *
 * Needs the app started with these variables pointing at the stand-in started here:
 *   REALTIME_MODEL=mock-realtime REALTIME_API_URL=http://127.0.0.1:4561/v1 REALTIME_API_KEY=voice-e2e-key
 *   TTS_API_URL=http://127.0.0.1:4561/v1/audio/speech TTS_API_KEY=voice-e2e-key
 * The Realtime answer comes from a real RTCPeerConnection in a second browser page (the "provider"),
 * which streams a tone and sends provider events over the data channel, so the client's WebRTC,
 * barge-in and cleanup paths run for real. Nothing here is used by the app itself.
 *
 * Run: E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… npm run test:e2e:voice
 */
import assert from "node:assert/strict";
import http from "node:http";
import { chromium, type Page } from "playwright";
import { startMockOpenAI } from "./mock-openai";
import { FAKE_MIC } from "./fake-mic";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const PORT = Number(process.env.VOICE_MOCK_PORT ?? 4561);
const KEY = "voice-e2e-key";
const { E2E_ADMIN_EMAIL: ADMIN_EMAIL, E2E_ADMIN_PASSWORD: ADMIN_PASSWORD } = process.env;
let step = 0;
const ok = (msg: string) => console.log(`  ✓ ${++step}. ${msg}`);

/** 16-bit mono WAV of a sine tone. */
function toneWav(seconds: number, hz = 440, rate = 24000): Buffer {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 12000), 44 + i * 2);
  return b;
}

type VoiceMock = {
  speech: { model: string; voice: string; input: string }[];
  calls: { sdp: string; session: { instructions: string; audio: { output: { voice: string } } } ; auth?: string }[];
  realtime: "ok" | "fail";
  answer?: (offer: string) => Promise<string>;
};

function startVoiceMock(): Promise<VoiceMock> {
  const m: VoiceMock = { speech: [], calls: [], realtime: "ok" };
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c));
    req.on("end", async () => {
      const raw = Buffer.concat(parts).toString("utf8");
      if (req.headers.authorization !== `Bearer ${KEY}`) return void res.writeHead(401).end();
      if (req.method === "POST" && req.url === "/v1/audio/speech") {
        m.speech.push(JSON.parse(raw));
        res.writeHead(200, { "content-type": "audio/wav" });
        return void res.end(toneWav(3));
      }
      if (req.method === "POST" && req.url === "/v1/realtime/calls") {
        const field = (name: string) => raw.match(new RegExp(`name="${name}"[^\\r]*\\r\\n(?:Content-Type: [^\\r]*\\r\\n)?\\r\\n([\\s\\S]*?)\\r\\n--`))?.[1] ?? "";
        const call = { sdp: field("sdp"), session: JSON.parse(field("session") || "{}"), auth: req.headers.authorization };
        m.calls.push(call);
        if (m.realtime === "fail" || !m.answer) return void res.writeHead(503, { "content-type": "application/json" }).end('{"error":{"message":"unavailable"}}');
        const sdp = await m.answer(call.sdp);
        res.writeHead(201, { "content-type": "application/sdp" });
        return void res.end(sdp);
      }
      res.writeHead(404).end();
    });
  });
  return new Promise((resolve) => server.listen(PORT, "127.0.0.1", () => resolve(m)));
}

const PEER = `
window.makeAnswer = async (offer) => {
  const pc = new RTCPeerConnection();
  window.pc = pc;
  window.received = [];
  const ac = new AudioContext();
  await ac.resume();
  const osc = ac.createOscillator();
  osc.frequency.value = 330;
  window.outGain = ac.createGain();
  window.outGain.gain.value = 0;
  const dest = ac.createMediaStreamDestination();
  osc.connect(window.outGain).connect(dest);
  osc.start();
  pc.addTrack(dest.stream.getAudioTracks()[0], dest.stream);
  pc.ondatachannel = (e) => { window.dc = e.channel; e.channel.onmessage = (m) => window.received.push(JSON.parse(m.data)); };
  await pc.setRemoteDescription({ type: "offer", sdp: offer });
  await pc.setLocalDescription(await pc.createAnswer());
  await new Promise((r) => { if (pc.iceGatheringState === "complete") r(); pc.onicegatheringstatechange = () => pc.iceGatheringState === "complete" && r(); setTimeout(r, 2000); });
  return pc.localDescription.sdp;
};
window.emit = (ev) => window.dc.send(JSON.stringify(ev));
`;

async function waitAttr(page: Page, selector: string, attr: string, want: string | RegExp, timeout = 10_000) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.locator(selector).first().getAttribute(attr).catch(() => null);
    if (v !== null && (typeof want === "string" ? v === want : want.test(v))) return v;
    if (Date.now() - t0 > timeout) throw new Error(`${selector}[${attr}] stayed ${v}, expected ${want}`);
    await page.waitForTimeout(40);
  }
}
const talk = (p: Page, on: boolean) => p.evaluate((v) => (window as unknown as { __talk: (on: boolean) => void }).__talk(v), on);

async function main() {
  assert.ok(ADMIN_EMAIL && ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD");
  const mock = await startVoiceMock();
  const chat = await startMockOpenAI(0, "e2e-key");
  const browser = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns"],
  });
  const errors: string[] = [];
  const ctx = await browser.newContext();
  let providerId: string | null = null;
  const api = async (method: string, path: string, data?: unknown) => {
    const state = await ctx.storageState();
    const token = state.cookies.find((c) => c.name === "nexora_csrf")?.value ?? "";
    const r = await ctx.request.fetch(`${BASE}${path}`, { method, data, headers: { "x-csrf-token": token, origin: BASE } });
    const body = await r.json().catch(() => ({}));
    if (!r.ok()) throw new Error(`${method} ${path} → ${r.status()} ${JSON.stringify(body)}`);
    return body;
  };
  try {
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && !/status of 502/.test(m.text()) && errors.push(m.text()));
    await page.addInitScript(FAKE_MIC);
    await page.goto(`${BASE}/login`);
    await page.waitForLoadState("networkidle");
    await page.fill("input[type=email]", ADMIN_EMAIL!);
    await page.fill("input[type=password]", ADMIN_PASSWORD!);
    await page.locator("form button.btn-primary").click();
    await page.waitForURL(/\/chat/);
    await api("PATCH", "/api/account", { locale: "en" });
    const p = await api("POST", "/api/admin/providers", { type: "openai_compatible", name: "Voice E2E chat", baseUrl: chat.url, apiKey: "e2e-key" });
    providerId = p.provider.id;
    const listed = await api("GET", `/api/admin/providers/${providerId}/models`);
    await api("POST", `/api/admin/providers/${providerId}/models`, { import: [listed.models[0]] });
    const all = await api("GET", "/api/admin/providers");
    const model = all.models.find((x: { provider_id: string }) => x.provider_id === providerId);
    await api("PATCH", `/api/admin/models/${model.id}`, { enabled: true });
    await api("PATCH", "/api/account", { defaultModelId: model.id });

    const cfg = await api("GET", "/api/voice/config");
    assert.equal(cfg.mode, "realtime");
    assert.equal(cfg.tts, "server");
    assert.ok(cfg.voices.includes("marin"));
    assert.ok(!JSON.stringify(cfg).includes(KEY), "no provider key in the config");
    ok("voice config: realtime + server speech detected from server env; keys never sent to the browser");

    // ---- Realtime over WebRTC ----
    const peer = await ctx.newPage();
    await peer.goto(`${BASE}/terms`);
    await peer.evaluate(PEER);
    mock.answer = (offer) => peer.evaluate((o) => (window as unknown as { makeAnswer: (o: string) => Promise<string> }).makeAnswer(o), offer);
    await page.goto(`${BASE}/chat`);
    await page.waitForLoadState("networkidle");
    const VM = "[data-testid=voice-mode]";
    await page.getByTestId("voice-mode-open").click();
    await waitAttr(page, VM, "data-state", "listening", 15_000);
    await waitAttr(page, VM, "data-transport", "realtime");
    assert.equal(await page.getByTestId("voice-transport").textContent(), "Live");
    const call = mock.calls.at(-1)!;
    assert.match(call.sdp, /^v=0/);
    assert.equal(call.auth, `Bearer ${KEY}`, "the server, not the browser, authenticates to the provider");
    assert.match(call.session.instructions, /Voice mode[\s\S]*Speak English/);
    await peer.waitForFunction(() => (window as unknown as { dc?: RTCDataChannel }).dc?.readyState === "open");
    await peer.waitForFunction(() => (window as unknown as { pc: RTCPeerConnection }).pc.connectionState === "connected", undefined, { timeout: 10_000 });
    const emit = (ev: object) => peer.evaluate((e) => (window as unknown as { emit: (e: object) => void }).emit(e), ev);
    await emit({ type: "input_audio_buffer.speech_started" });
    await emit({ type: "input_audio_buffer.speech_stopped" });
    await waitAttr(page, VM, "data-state", "thinking");
    await emit({ type: "conversation.item.input_audio_transcription.completed", transcript: "hello live" });
    await page.locator(`${VM} [data-role=user]`).getByText("hello live").waitFor();
    await peer.evaluate(() => ((window as unknown as { outGain: GainNode }).outGain.gain.value = 0.8));
    await emit({ type: "output_audio_buffer.started" });
    await emit({ type: "response.output_audio_transcript.delta", delta: "Hi from the live voice." });
    await waitAttr(page, VM, "data-state", "speaking");
    await page.locator(`${VM} [data-role=assistant]`).getByText("Hi from the live voice.").waitFor();
    await waitAttr(page, VM, "data-level", /^(0\.[1-9]|1)/, 5000); // the orb follows the provider's real audio
    // Interrupt button: local audio muted at once, provider told to cancel and clear its buffer.
    await page.getByRole("button", { name: "Interrupt" }).click();
    await waitAttr(page, VM, "data-state", "listening", 500);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll("audio")].every((a) => a.muted)), "assistant audio silenced instantly");
    await peer.waitForFunction(() => {
      const t = (window as unknown as { received: { type: string }[] }).received.map((e) => e.type);
      return t.includes("response.cancel") && t.includes("output_audio_buffer.clear");
    });
    // Provider-side barge-in (user starts talking while it speaks) also silences immediately.
    await emit({ type: "output_audio_buffer.started" });
    await waitAttr(page, VM, "data-state", "speaking");
    await emit({ type: "input_audio_buffer.speech_started" });
    await waitAttr(page, VM, "data-state", "listening", 500);
    await emit({ type: "response.done", response: { status: "cancelled" } });
    ok("realtime: SDP exchanged through the server, WebRTC connects, captions and states follow provider events, orb driven by remote audio, Interrupt and barge-in silence playback instantly and cancel the response");

    // Language switch reconnects with Arabic instructions; End releases everything.
    const callsBefore = mock.calls.length;
    await page.getByRole("radio", { name: "العربية" }).click();
    for (let i = 0; i < 100 && mock.calls.length === callsBefore; i++) await page.waitForTimeout(100);
    assert.equal(mock.calls.length, callsBefore + 1, "reconnected for the new language");
    assert.match(mock.calls.at(-1)!.session.instructions, /Speak Arabic/);
    await waitAttr(page, VM, "data-state", "listening", 15_000);
    await page.getByRole("button", { name: "End voice mode" }).click();
    await page.locator(VM).waitFor({ state: "detached" });
    assert.ok(await page.evaluate(() => (window as unknown as { __micTracks: MediaStreamTrack[] }).__micTracks.every((t) => t.readyState === "ended")), "microphone released");
    await peer.waitForFunction(() => ["disconnected", "closed", "failed"].includes((window as unknown as { pc: RTCPeerConnection }).pc.connectionState), undefined, { timeout: 15_000 });
    await page.getByText("Hi from the live voice.").first().waitFor(); // the exchange is shown in the chat
    ok("realtime: Arabic reconnects with Arabic instructions; End closes the peer connection and stops the microphone");

    // ---- Realtime unavailable → turn mode with server speech, barge-in during playback ----
    mock.realtime = "fail";
    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.getByTestId("voice-mode-open").click();
    await waitAttr(page, VM, "data-state", "listening", 15_000);
    await waitAttr(page, VM, "data-transport", "turn");
    await page.getByText("Live voice is unavailable, so turn-by-turn voice is used.").waitFor();
    await page.getByRole("radio", { name: "English" }).click();
    await page.waitForTimeout(600);
    const speechBefore = mock.speech.length;
    const chatBefore = chat.requests.length;
    await talk(page, true);
    await page.waitForTimeout(1100);
    await talk(page, false);
    await waitAttr(page, VM, "data-state", "speaking", 15_000);
    await waitAttr(page, VM, "data-playing", /^[1-9]/);
    const said = mock.speech.slice(speechBefore);
    assert.ok(said.length >= 1 && said[0].input.includes("Echo: voice transcript ok"), "reply text sent to server TTS");
    assert.ok(said[0].voice, "a voice is always chosen");
    assert.ok(chat.requests.slice(chatBefore).some((r) => r.path === "/v1/audio/transcriptions"));
    // Barge-in: the user talks over the 3 s reply → playback stops at once (no overlap), a new turn follows.
    await page.waitForTimeout(300);
    await talk(page, true);
    const tBarge = Date.now();
    await waitAttr(page, VM, "data-playing", "0", 1500);
    await waitAttr(page, VM, "data-state", "listening", 500);
    const bargeMs = Date.now() - tBarge;
    assert.ok(bargeMs < 1200, `barge-in took ${bargeMs} ms`);
    await page.waitForTimeout(900);
    const sttBefore = chat.requests.filter((r) => r.path === "/v1/audio/transcriptions").length;
    await talk(page, false);
    await waitAttr(page, VM, "data-state", /thinking|speaking/, 5000);
    for (let i = 0; i < 50 && chat.requests.filter((r) => r.path === "/v1/audio/transcriptions").length === sttBefore; i++) await page.waitForTimeout(100);
    assert.equal(chat.requests.filter((r) => r.path === "/v1/audio/transcriptions").length, sttBefore + 1, "what the user said over the assistant became the next turn");
    await waitAttr(page, VM, "data-state", "listening", 20_000);
    await page.getByRole("button", { name: "End voice mode" }).click();
    await page.locator(VM).waitFor({ state: "detached" });
    ok(`fallback: realtime failure → turn mode with server speech; barge-in stopped playback in ${bargeMs} ms and the interruption became the next turn`);

    assert.deepEqual(errors, [], "no browser errors");
    console.log(`\nVoice E2E passed (${step} checks).`);
  } finally {
    if (providerId) await api("DELETE", `/api/admin/providers/${providerId}`).catch(() => {});
    await browser.close();
    await chat.close();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error("\nVOICE E2E FAILED:", e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
