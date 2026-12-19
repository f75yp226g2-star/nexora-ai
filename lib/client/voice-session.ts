"use client";

/*
 * Voice Mode controller (no React). Two transports:
 *  - "realtime": WebRTC to the provider (full duplex, server VAD, barge-in by the provider).
 *    The SDP offer is exchanged by /api/voice/realtime with the server-side key.
 *  - "turn": local VAD (AnalyserNode RMS + silence) → MediaRecorder → POST /api/voice/turn,
 *    which streams the transcript, the reply text and per-sentence audio (or sentences for the
 *    browser's speech synthesis). Speaking while the assistant talks interrupts it at once.
 *
 * Every path out (stop, error, unmount, page hide, track ended) runs `teardown`, and errors
 * show for 1.8 s, then reset — the controls can never stay stuck red.
 */

import { ApiError, api, csrfToken, ndjson, rawApi } from "./api";
import { mediaErrorCode, micSupport, rms } from "./microphone";
import { AUDIO_MAX_MS, extensionForMime, pickRecorderMime } from "@/lib/audio-rules";
import type { VoiceEvent } from "@/lib/voice-events";
import { pcmToWav } from "@/lib/voice-text";

export type VoiceState = "idle" | "connecting" | "listening" | "thinking" | "speaking" | "error";
export type VoiceTransport = "realtime" | "turn";
export type VoiceLang = "ar" | "en";
export type VoiceOutput = "none" | "server" | "device";
export type VoiceConfig = { mode: VoiceTransport; tts: "server" | "browser"; voices: string[]; defaultVoice: string | null };

export const VOICE_ERROR_MS = 1800;

/** Voice-activity detection tuned for phones and laptops. */
export const VAD_DEFAULTS = {
  minThreshold: 0.012, // absolute floor (RMS of a −38 dBFS signal)
  floorFactor: 2.6, // speech = level above noise floor × this
  onsetMs: 120, // sustained this long → speech started
  silenceMs: 750, // quiet this long → speech ended
  bargeFactor: 1.8, // while the assistant talks, require louder speech (echo safety)…
  bargeOnsetMs: 220, // …for longer
  calibrateMs: 400, // first readings of a session: learn the room's noise level, detect nothing
  relativeEnd: 0.25, // speech also ends when the level falls below this share of the speaker's own level (noisy rooms)
};

/** Energy-based voice-activity detector with an adaptive noise floor. Pure; unit-tested. */
export class Vad {
  floor = 0.004;
  voiced = false;
  private above: number | null = null;
  private below: number | null = null;
  /** Calibration runs once per detector, not per turn, so barge-in is never delayed by it. */
  private calibratedAt: number | null = null;
  private calibration: number[] = [];
  private speechLevel = 0;
  constructor(private p = VAD_DEFAULTS) {}

  reset() {
    this.voiced = false;
    this.above = this.below = null;
  }

  threshold(barge = false) {
    const base = Math.max(this.p.minThreshold, this.floor * this.p.floorFactor);
    return barge ? base * this.p.bargeFactor : base;
  }

  /** Feed one level reading; returns "start" / "end" on transitions. */
  update(level: number, now: number, barge = false): "start" | "end" | null {
    if (this.calibratedAt === null || now - this.calibratedAt < this.p.calibrateMs) {
      // A steady fan or street hum above the absolute floor must not read as endless speech.
      this.calibratedAt ??= now;
      this.calibration.push(level);
      const sorted = [...this.calibration].sort((a, b) => a - b);
      this.floor = Math.max(this.floor, sorted[Math.floor(sorted.length / 2)]);
      return null;
    }
    const th = this.threshold(barge);
    // Learn the room only while the assistant is silent: its own echo must not raise the floor.
    if (!this.voiced && !barge && level < th) this.floor = this.floor * 0.95 + Math.min(level, th) * 0.05;
    const endTh = this.voiced ? Math.max(th, this.speechLevel * this.p.relativeEnd) : th;
    if (this.voiced && level >= endTh) this.speechLevel = this.speechLevel * 0.92 + level * 0.08;
    if (level >= (this.voiced ? endTh : th)) {
      this.below = null;
      if (this.above === null) this.above = now;
      if (!this.voiced && now - this.above >= (barge ? this.p.bargeOnsetMs : this.p.onsetMs)) {
        this.voiced = true;
        this.speechLevel = level;
        return "start";
      }
    } else {
      this.above = null;
      if (this.voiced) {
        if (this.below === null) this.below = now;
        if (now - this.below >= this.p.silenceMs) {
          this.voiced = false;
          this.below = null;
          return "end";
        }
      }
    }
    return null;
  }
}

export type TurnStart = { conversationId: string | null; userMessageId: string | null; assistantMessageId: string | null; title?: string; model: { id: string; name: string } };
export type TurnEnd = {
  userText: string;
  assistantText: string;
  status: "complete" | "stopped" | "error";
  persisted: boolean;
  start: TurnStart | null;
};

export type VoiceSessionOptions = {
  lang: VoiceLang;
  voice: string | null;
  pushToTalk?: boolean;
  /** Current chat context for turn mode (read at each turn). */
  context: () => { modelId: string | null; edition: string | null; conversationId: string | null; temporary: boolean; history: { role: "user" | "assistant"; content: string }[] };
  on: {
    state?: (s: VoiceState) => void;
    config?: (c: VoiceConfig) => void;
    error?: (code: string, fatal: boolean) => void;
    /** Something degraded but the conversation goes on (e.g. AI voice unavailable → device voice). */
    warning?: (code: string, ref?: string) => void;
    /** What the user hears and whether the AI voice is still being generated. */
    status?: (s: { output: VoiceOutput; preparing: boolean }) => void;
    caption?: (role: "user" | "assistant", text: string, final: boolean) => void;
    turnStart?: (s: TurnStart) => void;
    turnEnd?: (t: TurnEnd) => void;
    /** Realtime was configured but could not connect: continuing in turn mode. */
    fallback?: (code: string) => void;
  };
};

type Ctor = typeof AudioContext;

export class VoiceSession {
  state: VoiceState = "idle";
  transport: VoiceTransport | null = null;
  config: VoiceConfig | null = null;
  muted = false;
  pushToTalk: boolean;
  private o: VoiceSessionOptions;
  private closed = true;
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private inAnalyser?: AnalyserNode;
  private outAnalyser?: AnalyserNode;
  private outGain?: GainNode;
  private buf = new Float32Array(1024);
  private inLevel = 0;
  private synthLevel = 0;
  private tickTimer?: ReturnType<typeof setInterval>;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private errTimer?: ReturnType<typeof setTimeout>;
  private vad = new Vad();
  // turn mode
  private mime = "";
  private recorder?: MediaRecorder;
  private recChunks: Blob[] = [];
  private recStart = 0;
  private speechActive = false;
  private utteranceStart = 0;
  private talking = false;
  private gen = 0;
  private turnAbort?: AbortController;
  private sources = new Set<AudioBufferSourceNode>();
  private playHead = 0;
  private pending = 0;
  private streamDone = true;
  private decodeChain: Promise<void> = Promise.resolve();
  // realtime
  private pc?: RTCPeerConnection;
  private dc?: RTCDataChannel;
  private audioEl?: HTMLAudioElement;
  private rtAnalyser?: AnalyserNode;
  private rt = { user: "", assistant: "" };
  // output
  private player?: HTMLAudioElement; // unlocked in the opening tap: plays when the AudioContext can't
  private playerDone?: () => void;
  private output: VoiceOutput = "none";
  private preparing = false;
  private warned = new Set<string>();
  private reports = 0;

  constructor(opts: VoiceSessionOptions) {
    this.o = opts;
    this.pushToTalk = Boolean(opts.pushToTalk);
  }

  get lang() {
    return this.o.lang;
  }

  /**
   * Start. Call from a click/tap handler: the AudioContext and speech synthesis are unlocked
   * synchronously here (iOS Safari only allows that inside a user gesture).
   */
  start() {
    if (!this.closed) return; // lock: one session at a time
    this.closed = false;
    this.clearError();
    this.setState("connecting");
    try {
      const C: Ctor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext;
      if (!C) throw new Error("no AudioContext");
      const ctx = new C();
      this.ctx = ctx;
      void ctx.resume?.();
      const silent = ctx.createBufferSource();
      silent.buffer = ctx.createBuffer(1, 1, 22050);
      silent.connect(ctx.destination);
      silent.start(0);
      this.outGain = ctx.createGain();
      this.outAnalyser = ctx.createAnalyser();
      this.outAnalyser.fftSize = 1024;
      this.outGain.connect(this.outAnalyser);
      this.outAnalyser.connect(ctx.destination);
    } catch {
      return this.fail("voice_unsupported", true);
    }
    try {
      const el = new Audio();
      el.setAttribute("playsinline", "");
      el.preload = "auto";
      el.src = URL.createObjectURL(new Blob([pcmToWav(new Uint8Array(480), 8000) as BlobPart], { type: "audio/wav" }));
      void el.play().catch(() => {});
      this.player = el;
    } catch {
      /* no <audio> fallback */
    }
    this.warned.clear();
    this.reports = 0;
    this.setOutput("none");
    if ("speechSynthesis" in window) {
      try {
        const u = new SpeechSynthesisUtterance(" ");
        u.volume = 0;
        window.speechSynthesis.speak(u);
      } catch {
        /* no speech synthesis */
      }
    }
    void this.open();
  }

  /** End the session and release everything. Safe to call at any time, repeatedly. */
  stop() {
    if (this.closed && this.state === "idle") return;
    this.closed = true;
    this.teardown(true);
    this.clearError();
    this.setState("idle");
  }

  /** Language or voice changed: reconnect (realtime) or apply from the next turn (turn mode). */
  async update(opts: { lang?: VoiceLang; voice?: string | null }) {
    const changed = (opts.lang && opts.lang !== this.o.lang) || (opts.voice !== undefined && opts.voice !== this.o.voice);
    if (opts.lang) this.o.lang = opts.lang;
    if (opts.voice !== undefined) this.o.voice = opts.voice;
    if (!changed || this.closed) return;
    if (this.transport === "realtime") {
      this.teardown(false);
      this.setState("connecting");
      await this.open();
    } else if (this.state === "speaking" || this.state === "thinking") {
      this.interrupt();
    }
  }

  /** Stop the assistant immediately (button, or the user started speaking). */
  interrupt(fromBargeIn = false) {
    if (this.closed) return;
    this.gen++;
    this.turnAbort?.abort();
    this.turnAbort = undefined;
    this.stopPlayback();
    if (this.transport === "realtime") {
      if (this.audioEl) this.audioEl.muted = true;
      this.send({ type: "response.cancel" });
      this.send({ type: "output_audio_buffer.clear" });
      this.setState("listening");
      return;
    }
    if (fromBargeIn) {
      // Keep the recorder that is already running: it holds the start of what the user says.
      this.speechActive = true;
      this.utteranceStart = performance.now();
      this.setState("listening");
    } else {
      this.toListening(true);
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !muted && !(this.pushToTalk && this.transport === "realtime" && !this.talking)));
    if (muted && this.transport === "turn" && this.speechActive) {
      this.speechActive = false;
      this.vad.reset();
      this.ensureRecorder(true);
    }
  }

  setPushToTalk(on: boolean) {
    this.pushToTalk = on;
    this.talking = false;
    this.vad.reset();
    this.speechActive = false;
    if (this.transport === "realtime") {
      this.send({
        type: "session.update",
        session: { type: "realtime", audio: { input: { turn_detection: on ? null : { type: "server_vad", silence_duration_ms: 500, create_response: true, interrupt_response: true } } } },
      });
      this.setMuted(this.muted);
    } else if (this.state === "listening") {
      this.ensureRecorder(true);
    }
  }

  /** Push-to-talk: pressed. */
  talkDown() {
    if (this.closed || !this.pushToTalk || this.talking) return;
    if (this.state === "speaking" || this.state === "thinking") this.interrupt();
    this.talking = true;
    if (this.transport === "realtime") {
      this.send({ type: "input_audio_buffer.clear" });
      this.setMuted(this.muted);
      this.setState("listening");
      return;
    }
    this.ensureRecorder(true);
    this.utteranceStart = performance.now();
    this.setState("listening");
  }

  /** Push-to-talk: released. */
  talkUp() {
    if (this.closed || !this.talking) return;
    this.talking = false;
    if (this.transport === "realtime") {
      this.setMuted(this.muted);
      this.send({ type: "input_audio_buffer.commit" });
      this.send({ type: "response.create" });
      this.setState("thinking");
      return;
    }
    void this.submit();
  }

  /** Live input / output levels (0…1) for the orb and waveform. */
  levels(): { input: number; output: number } {
    let output = 0;
    const out = this.transport === "realtime" ? this.rtAnalyser : this.sources.size ? this.outAnalyser : undefined;
    if (out) {
      out.getFloatTimeDomainData(this.buf);
      output = rms(this.buf);
    }
    if (this.playerDone) this.synthLevel = Math.max(this.synthLevel, 0.18 + Math.random() * 0.2); // <audio> has no analyser
    this.synthLevel *= 0.9;
    return { input: this.muted ? 0 : this.inLevel, output: Math.max(output, this.synthLevel) };
  }

  /** For tests and the UI: what is going on right now. */
  snapshot() {
    return { state: this.state, transport: this.transport, playing: this.sources.size + (this.playerDone ? 1 : 0), pending: this.pending, muted: this.muted, pushToTalk: this.pushToTalk, output: this.output, preparing: this.preparing };
  }

  // ---------------------------------------------------------------------------------------

  private setState(s: VoiceState) {
    if (this.state === s) return;
    this.state = s;
    this.o.on.state?.(s);
  }

  private setOutput(o: VoiceOutput) {
    this.output = o;
    this.o.on.status?.({ output: this.output, preparing: this.preparing });
  }

  private setPreparing(on: boolean) {
    if (this.preparing === on) return;
    this.preparing = on;
    this.o.on.status?.({ output: this.output, preparing: on });
  }

  /** Show a warning once per session (the conversation goes on). */
  private warn(code: string, ref?: string) {
    if (this.warned.has(code)) return;
    this.warned.add(code);
    this.o.on.warning?.(code, ref);
  }

  /** Log a voice problem in the console and in Admin → Errors, so it is never silent. */
  private report(code: string, detail = "") {
    console.warn("[voice]", code, detail);
    if (this.reports++ >= 5) return;
    void fetch("/api/client-errors", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken() },
      body: JSON.stringify({ message: `voice:${code}${detail ? `: ${detail}` : ""}`.slice(0, 2000), path: location.pathname }),
    }).catch(() => {});
  }

  private later(ms: number, fn: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  private clearError() {
    if (this.errTimer) clearTimeout(this.errTimer);
    this.errTimer = undefined;
  }

  /** Show an error for 1.8 s. Fatal errors end the session; others resume listening. */
  private fail(code: string, fatal: boolean) {
    this.o.on.error?.(code, fatal);
    if (fatal) {
      this.closed = true;
      this.teardown(true);
    } else {
      this.gen++;
      this.turnAbort?.abort();
      this.stopPlayback();
    }
    this.setState("error");
    this.clearError();
    this.errTimer = setTimeout(() => {
      this.errTimer = undefined;
      if (fatal || this.closed) this.setState("idle");
      else if (this.transport === "realtime") this.setState("listening");
      else this.toListening(true);
    }, VOICE_ERROR_MS);
  }

  private async open() {
    const support = micSupport();
    if (!support.secure) return this.fail("mic_insecure", true);
    let cfg: VoiceConfig;
    try {
      cfg = this.config ?? (await api<VoiceConfig>("/api/voice/config"));
    } catch (e) {
      return this.fail(e instanceof ApiError ? e.code : "network", true);
    }
    if (this.closed) return;
    this.config = cfg;
    this.o.on.config?.(cfg);
    // Never stay on "Connecting…": a permission prompt that is never answered, or a stuck
    // network, ends with a clear message.
    this.later(40_000, () => {
      if (!this.closed && this.state === "connecting") {
        this.report("voice_connect_timeout", `transport=${this.transport ?? "none"}`);
        this.fail("voice_connect_timeout", true);
      }
    });
    if (!this.stream) {
      try {
        this.stream = await Promise.race([
          navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new DOMException("microphone prompt not answered", "TimeoutError")), 20_000)),
        ]);
      } catch (e) {
        if ((e as DOMException).name === "TimeoutError") return this.fail("mic_timeout", true);
        return this.fail(this.closed ? "voice_failed" : mediaErrorCode(e), true);
      }
      if (this.closed) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = undefined;
        return;
      }
      const src = this.ctx!.createMediaStreamSource(this.stream);
      this.inAnalyser = this.ctx!.createAnalyser();
      this.inAnalyser.fftSize = 1024;
      src.connect(this.inAnalyser);
      this.stream.getAudioTracks().forEach((t) => (t.onended = () => !this.closed && this.fail("mic_unavailable", true)));
    }
    this.tickTimer ??= setInterval(() => this.tick(), 30);

    if (cfg.mode === "realtime" && typeof RTCPeerConnection === "function") {
      try {
        await this.openRealtime();
        return;
      } catch (e) {
        if (this.closed) return;
        this.closeRealtime();
        this.o.on.fallback?.(e instanceof ApiError ? e.code : "realtime_failed");
      }
    }
    if (!support.recorder) return this.fail("voice_unsupported", true);
    this.transport = "turn";
    this.mime = pickRecorderMime((t) => MediaRecorder.isTypeSupported(t));
    this.toListening(true);
  }

  /** Release resources. `full` also closes the microphone and the AudioContext. */
  private teardown(full: boolean) {
    this.gen++;
    this.turnAbort?.abort();
    this.turnAbort = undefined;
    this.stopPlayback();
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.discardRecorder();
    this.closeRealtime();
    this.speechActive = this.talking = false;
    this.vad.reset();
    if (!full) return;
    if (this.player) {
      this.player.pause();
      if (this.player.src.startsWith("blob:")) URL.revokeObjectURL(this.player.src);
      this.player.removeAttribute("src");
      this.player = undefined;
    }
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = undefined;
    this.stream?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.stream = undefined;
    this.inAnalyser = undefined;
    this.inLevel = 0;
    const ctx = this.ctx;
    this.ctx = undefined;
    this.outGain = this.outAnalyser = undefined;
    void ctx?.close().catch(() => {});
    this.transport = null;
  }

  private tick() {
    if (!this.inAnalyser || this.closed) return;
    this.inAnalyser.getFloatTimeDomainData(this.buf);
    this.inLevel = rms(this.buf);
    if (this.transport !== "turn" || this.muted || this.state === "error" || this.state === "connecting") return;
    const now = performance.now();
    if (this.pushToTalk) {
      if (this.talking && now - this.utteranceStart > AUDIO_MAX_MS) this.talkUp();
      return;
    }
    const assistantBusy = this.state === "speaking" || this.state === "thinking";
    const ev = this.vad.update(this.inLevel, now, assistantBusy);
    if (assistantBusy) {
      if (ev === "start") this.interrupt(true); // barge-in
      return;
    }
    if (this.state !== "listening") return;
    if (ev === "start" && !this.speechActive) {
      this.speechActive = true;
      this.utteranceStart = now;
    } else if (this.speechActive && (ev === "end" || now - this.utteranceStart > AUDIO_MAX_MS)) {
      this.speechActive = false;
      void this.submit();
    } else if (!this.speechActive && now - this.recStart > 30_000) {
      this.ensureRecorder(true); // keep idle recordings short
    }
  }

  // ---- turn mode: recording ----------------------------------------------------------------

  private toListening(freshRecorder: boolean) {
    if (this.closed) return;
    this.speechActive = false;
    this.vad.reset();
    if (freshRecorder || !this.recorder) this.ensureRecorder(true);
    this.setState("listening");
  }

  private ensureRecorder(fresh: boolean) {
    if (!this.stream || (this.recorder && !fresh)) return;
    this.discardRecorder();
    try {
      const r = new MediaRecorder(this.stream, this.mime ? { mimeType: this.mime } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.start(250);
      this.recorder = r;
      this.recChunks = chunks;
      this.recStart = performance.now();
    } catch (e) {
      this.fail(mediaErrorCode(e), true);
    }
  }

  private discardRecorder() {
    const r = this.recorder;
    this.recorder = undefined;
    if (!r) return;
    r.ondataavailable = r.onstop = null;
    try {
      if (r.state !== "inactive") r.stop();
    } catch {
      /* already stopped */
    }
  }

  private finishRecorder(): Promise<Blob | null> {
    const r = this.recorder;
    const chunks = this.recChunks;
    this.recorder = undefined;
    if (!r || r.state === "inactive") return Promise.resolve(null);
    return new Promise((resolve) => {
      const done = () => resolve(new Blob(chunks, { type: r.mimeType || this.mime || "audio/webm" }));
      const t = setTimeout(done, 1500); // Safari sometimes never fires onstop
      r.onstop = () => {
        clearTimeout(t);
        done();
      };
      try {
        r.stop();
      } catch {
        clearTimeout(t);
        done();
      }
    });
  }

  // ---- turn mode: one exchange -------------------------------------------------------------

  private async submit() {
    const blob = await this.finishRecorder();
    if (this.closed) return;
    // A new recorder runs while the assistant thinks and speaks, so barge-in keeps its start.
    this.ensureRecorder(true);
    if (!blob || blob.size < 1500) return this.toListening(true);
    const gen = ++this.gen;
    this.setState("thinking");
    const ac = new AbortController();
    this.turnAbort = ac;
    const c = this.o.context();
    const fd = new FormData();
    fd.append("audio", blob, `speech.${extensionForMime(blob.type)}`);
    fd.append("lang", this.o.lang);
    if (this.o.voice) fd.append("voice", this.o.voice);
    if (c.modelId) fd.append("modelId", c.modelId);
    if (c.edition) fd.append("edition", c.edition);
    if (c.conversationId && !c.temporary) fd.append("conversationId", c.conversationId);
    if (c.temporary) {
      fd.append("temporary", "true");
      fd.append("history", JSON.stringify(c.history.slice(-40)));
    }
    // Stall watchdog: no data for 45 s (the server bounds speech at 25 s) ends the turn cleanly.
    let stall: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      if (stall) clearTimeout(stall);
      stall = setTimeout(() => {
        if (gen !== this.gen || this.closed) return;
        this.report("voice_timeout", "no data from /api/voice/turn for 45 s");
        this.fail("voice_timeout", false);
      }, 45_000);
    };
    arm();
    let res: Response;
    try {
      res = await rawApi("/api/voice/turn", { body: fd, signal: ac.signal });
    } catch (e) {
      clearTimeout(stall);
      if (gen !== this.gen || this.closed) return;
      const code = e instanceof ApiError ? e.code : (e as Error).name === "AbortError" ? "" : "network";
      if (!code || code === "voice_no_speech") return this.toListening(true);
      return this.fail(code, code === "unauthorized" || code === "feature_disabled");
    }
    this.streamDone = false;
    this.pending = 0;
    const turn: TurnEnd = { userText: "", assistantText: "", status: "complete", persisted: false, start: null };
    let errorCode: string | null = null;
    try {
      for await (const ev of ndjson<VoiceEvent>(res)) {
        if (gen !== this.gen) break;
        arm();
        if (ev.t === "transcript") {
          turn.userText = ev.text;
          this.o.on.caption?.("user", ev.text, true);
        } else if (ev.t === "start") {
          turn.start = ev;
          turn.persisted = Boolean(ev.assistantMessageId);
          this.o.on.turnStart?.(ev);
        } else if (ev.t === "text") {
          turn.assistantText += ev.text;
          this.o.on.caption?.("assistant", turn.assistantText, false);
        } else if (ev.t === "speech") {
          this.setPreparing(true);
        } else if (ev.t === "audio") {
          this.setPreparing(false);
          this.playAudio(gen, ev.data, ev.mime, ev.text);
        } else if (ev.t === "say") {
          this.setPreparing(false);
          this.say(gen, ev.text);
        } else if (ev.t === "tts_error") {
          console.warn("[voice] server speech failed:", ev.code, ev.ref ? `(ref ${ev.ref})` : "");
          this.warn(ev.code, ev.ref);
        } else if (ev.t === "error") {
          errorCode = ev.code;
        } else if (ev.t === "done") {
          turn.status = ev.status === "stopped" ? "stopped" : ev.status === "complete" ? "complete" : "error";
        }
      }
    } catch (e) {
      if (gen === this.gen && (e as Error).name !== "AbortError") errorCode = errorCode ?? "network";
    }
    clearTimeout(stall);
    this.setPreparing(false);
    if (gen !== this.gen) {
      turn.status = "stopped";
      this.o.on.turnEnd?.(turn);
      return;
    }
    this.o.on.caption?.("assistant", turn.assistantText, true);
    this.o.on.turnEnd?.(turn);
    this.streamDone = true;
    if (errorCode) return this.fail(errorCode, false);
    this.maybeDone(gen);
  }

  private maybeDone(gen: number) {
    if (gen !== this.gen || !this.streamDone || this.pending > 0 || this.closed) return;
    if (this.state === "speaking" || this.state === "thinking") this.toListening(true);
  }

  /** Make sure Web Audio can actually play (iOS suspends it after the microphone starts). */
  private async ensureRunning(ctx: AudioContext): Promise<boolean> {
    if (ctx.state === "running") return true;
    await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1200))]);
    return (ctx.state as string) === "running";
  }

  /**
   * Play one piece of server speech. Web Audio first (gapless, gives the orb a real level); if the
   * AudioContext can't run, the <audio> element unlocked in the opening tap; if the audio can't
   * be decoded or played at all, the device voice reads `text`. Every failure is reported.
   */
  private playAudio(gen: number, b64: string, mime: string, text: string) {
    this.pending++;
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    this.decodeChain = this.decodeChain.then(async () => {
      if (gen !== this.gen) return void this.pending--;
      const ctx = this.ctx;
      try {
        if (!ctx || !this.outGain || !(await this.ensureRunning(ctx))) {
          this.report("audio_context_suspended", `state=${ctx?.state ?? "none"}; using <audio>`);
          await this.playElement(gen, bytes, mime);
          return;
        }
        const audio = await ctx.decodeAudioData(bytes.buffer.slice(0) as ArrayBuffer);
        if (gen !== this.gen || !this.outGain) return void this.pending--;
        const src = ctx.createBufferSource();
        src.buffer = audio;
        src.connect(this.outGain);
        const at = Math.max(ctx.currentTime + 0.02, this.playHead);
        src.start(at);
        this.playHead = at + audio.duration;
        this.sources.add(src);
        this.setOutput("server");
        this.setState("speaking");
        const finish = () => {
          if (!this.sources.delete(src)) return;
          this.pending--;
          this.maybeDone(gen);
        };
        src.onended = finish;
        // If the clock stops (audio device lost, tab throttled), don't wait forever.
        this.later((at - ctx.currentTime + audio.duration) * 1000 + 3000, () => {
          if (this.sources.has(src)) {
            this.report("tts_playback_stalled", `ctx=${ctx.state}`);
            finish();
          }
        });
      } catch (e) {
        this.pending--;
        if (gen !== this.gen) return;
        this.report("tts_playback_failed", `${mime}: ${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? e}`);
        this.warn("tts_playback_failed");
        this.say(gen, text);
      }
    });
  }

  /** Play through the unlocked <audio> element; resolves when finished (or stopped / failed). */
  private playElement(gen: number, bytes: Uint8Array, mime: string): Promise<void> {
    const el = this.player;
    if (!el) return Promise.reject(new Error("no audio element"));
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        this.playerDone = undefined;
        el.onended = el.onerror = null;
        URL.revokeObjectURL(url);
        if (err) return reject(err);
        this.pending--;
        this.maybeDone(gen);
        resolve();
      };
      this.playerDone = () => done();
      el.onended = () => done();
      el.onerror = () => done(new Error(`audio element: ${el.error?.message ?? el.error?.code ?? "error"}`));
      el.src = url;
      el.play().then(
        () => {
          this.setOutput("server");
          this.setState("speaking");
          // Safety net in case "ended" never fires.
          const ms = (Number.isFinite(el.duration) ? el.duration : 30) * 1000 + 3000;
          this.later(ms, () => done());
        },
        (e: Error) => done(e),
      );
    });
  }

  private say(gen: number, text: string) {
    if (!("speechSynthesis" in window)) {
      this.report("no_voice_output", "no speechSynthesis");
      this.warn("no_voice_output");
      return;
    }
    this.pending++;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = this.o.lang === "ar" ? "ar-SA" : "en-US";
    const voices = window.speechSynthesis.getVoices();
    u.voice = bestDeviceVoice(voices, this.o.lang, this.o.voice);
    if (!u.voice && voices.length) {
      // e.g. Android/Windows without an Arabic voice installed: say so instead of staying silent.
      this.report("device_voice_missing", `lang=${this.o.lang}; ${voices.length} voices`);
      this.warn("device_voice_missing");
    }
    u.rate = 1.02;
    let finished = false;
    let started = false;
    const end = () => {
      if (finished) return;
      finished = true;
      this.pending--;
      this.maybeDone(gen);
    };
    u.onstart = () => {
      started = true;
      if (gen !== this.gen) return;
      this.setOutput("device");
      this.setState("speaking");
    };
    u.onboundary = () => (this.synthLevel = 0.35); // no audio graph for speech synthesis: pulse on words
    u.onend = end;
    u.onerror = (e) => {
      if (e.error !== "interrupted" && e.error !== "canceled") {
        this.report("device_voice_failed", `${e.error}; lang=${u.lang}; voice=${u.voice?.name ?? "default"}`);
        this.warn("device_voice_failed");
      }
      end();
    };
    // Some engines never report the end, or never start at all: don't wait forever.
    this.later(4000 + text.length * 90, end);
    this.later(3500, () => {
      if (!started && !finished && gen === this.gen) {
        this.report("device_voice_silent", `lang=${u.lang}; voice=${u.voice?.name ?? "default"}`);
        this.warn("device_voice_failed");
      }
    });
    window.speechSynthesis.resume(); // Chrome can be left paused
    window.speechSynthesis.speak(u);
  }

  private stopPlayback() {
    for (const s of this.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* not started */
      }
      s.disconnect();
    }
    this.sources.clear();
    if (this.player && this.playerDone) {
      this.player.pause(); // its pending promise is abandoned with the old decode chain
      this.playerDone = undefined;
      this.player.onended = this.player.onerror = null;
    }
    this.pending = 0;
    this.playHead = 0;
    this.decodeChain = Promise.resolve();
    this.synthLevel = 0;
    this.setPreparing(false);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  // ---- realtime ----------------------------------------------------------------------------

  private send(ev: Record<string, unknown>) {
    if (this.dc?.readyState === "open") this.dc.send(JSON.stringify(ev));
  }

  private async openRealtime() {
    const ctx = this.ctx!;
    const stream = this.stream!;
    this.transport = "realtime";
    const pc = new RTCPeerConnection();
    this.pc = pc;
    stream.getAudioTracks().forEach((t) => pc.addTrack(t, stream));
    const audio = new Audio();
    audio.autoplay = true;
    audio.setAttribute("playsinline", "");
    this.audioEl = audio;
    const analyser = ctx.createAnalyser(); // levels only: the <audio> element plays the sound
    analyser.fftSize = 1024;
    pc.ontrack = (e) => {
      const remote = e.streams[0] ?? new MediaStream([e.track]);
      audio.srcObject = remote;
      void audio.play().catch(() => {});
      try {
        ctx.createMediaStreamSource(remote).connect(analyser);
        this.rtAnalyser = analyser;
      } catch {
        /* no level meter */
      }
    };
    const dc = pc.createDataChannel("oai-events");
    this.dc = dc;
    dc.onmessage = (m) => {
      try {
        this.onRealtimeEvent(JSON.parse(String(m.data)));
      } catch {
        /* ignore malformed */
      }
    };
    const opened = new Promise<void>((resolve, reject) => {
      dc.onopen = () => resolve();
      this.later(15_000, () => reject(new ApiError("timeout", 504)));
      pc.onconnectionstatechange = () => pc.connectionState === "failed" && reject(new ApiError("realtime_failed", 502));
    });
    opened.catch(() => {}); // if the offer fails first, this timer must not become an uncaught error
    await pc.setLocalDescription(await pc.createOffer());
    await iceGathered(pc, 1500);
    const res = await rawApi("/api/voice/realtime", { json: { sdp: pc.localDescription?.sdp ?? "", lang: this.o.lang, voice: this.o.voice } });
    const answer = await res.text();
    if (this.closed || this.pc !== pc) return;
    await pc.setRemoteDescription({ type: "answer", sdp: answer });
    await opened;
    if (this.closed || this.pc !== pc) return;
    pc.onconnectionstatechange = () => {
      if (!this.closed && this.pc === pc && (pc.connectionState === "failed" || pc.connectionState === "closed")) this.fail("realtime_disconnected", true);
    };
    if (this.pushToTalk) this.setPushToTalk(true);
    this.setMuted(this.muted);
    this.setState("listening");
  }

  private closeRealtime() {
    if (this.dc) {
      this.dc.onmessage = this.dc.onopen = null;
      try {
        this.dc.close();
      } catch {
        /* closed */
      }
    }
    if (this.pc) {
      this.pc.ontrack = this.pc.onconnectionstatechange = null;
      try {
        this.pc.close();
      } catch {
        /* closed */
      }
    }
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.srcObject = null;
    }
    this.dc = this.pc = this.audioEl = this.rtAnalyser = undefined;
    this.rt = { user: "", assistant: "" };
  }

  private onRealtimeEvent(e: { type: string; [k: string]: unknown }) {
    if (this.closed) return;
    switch (e.type) {
      case "input_audio_buffer.speech_started":
        // Barge-in: silence the assistant locally at once; the provider cancels the response.
        if (this.audioEl) this.audioEl.muted = true;
        this.setState("listening");
        break;
      case "input_audio_buffer.speech_stopped":
      case "response.created":
        if (this.state !== "speaking") this.setState("thinking");
        break;
      case "output_audio_buffer.started":
        if (this.audioEl) this.audioEl.muted = false;
        this.setState("speaking");
        break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        if (this.state === "speaking") this.setState("listening");
        break;
      case "conversation.item.input_audio_transcription.completed":
        this.rt.user = String(e.transcript ?? "");
        this.o.on.caption?.("user", this.rt.user, true);
        break;
      case "response.output_audio_transcript.delta":
        this.rt.assistant += String(e.delta ?? "");
        this.o.on.caption?.("assistant", this.rt.assistant, false);
        break;
      case "response.done": {
        const status = (e.response as { status?: string } | undefined)?.status;
        this.o.on.caption?.("assistant", this.rt.assistant, true);
        if (this.rt.user || this.rt.assistant) {
          this.o.on.turnEnd?.({ userText: this.rt.user, assistantText: this.rt.assistant, status: status === "cancelled" ? "stopped" : "complete", persisted: false, start: null });
        }
        this.rt = { user: "", assistant: "" };
        if (this.state === "thinking") this.setState("listening");
        break;
      }
      case "error": {
        const err = e.error as { code?: string; type?: string } | undefined;
        if (err?.code === "response_cancel_not_active") break; // harmless race after an interrupt
        this.fail("realtime_error", false);
        break;
      }
    }
  }
}

/**
 * The most natural device voice for a language: the user's pick, else a neural / enhanced voice
 * (Google, Microsoft "Natural" or "Online", Apple "Premium"/"Enhanced"/Siri), else any match.
 */
export function bestDeviceVoice(voices: Pick<SpeechSynthesisVoice, "name" | "lang" | "localService">[], lang: VoiceLang, picked: string | null) {
  const chosen = picked ? voices.find((v) => v.name === picked) : undefined;
  if (chosen) return chosen as SpeechSynthesisVoice;
  const match = voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(lang));
  const score = (v: Pick<SpeechSynthesisVoice, "name" | "lang" | "localService">) =>
    (/natural|neural|premium|enhanced|siri|online/i.test(v.name) ? 4 : 0) +
    (/google/i.test(v.name) ? 3 : 0) +
    (lang === "en" && /en-us/i.test(v.lang) ? 1 : 0) +
    (lang === "ar" && /ar-sa/i.test(v.lang) ? 1 : 0) +
    (/compact|espeak|novelty|bells|whisper|zarvox|bad news|jester/i.test(v.name) ? -6 : 0);
  return (match.sort((a, b) => score(b) - score(a))[0] as SpeechSynthesisVoice | undefined) ?? null;
}

function iceGathered(pc: RTCPeerConnection, maxMs: number): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, maxMs);
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(t);
        resolve();
      }
    });
  });
}
