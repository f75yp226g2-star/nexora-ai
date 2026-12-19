"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { VoiceSession, type VoiceOutput, type TurnEnd, type TurnStart, type VoiceConfig, type VoiceLang, type VoiceSessionOptions, type VoiceState } from "@/lib/client/voice-session";
import type { DictKey } from "@/lib/i18n/locales/en";

type VoiceWarning = { code: string; ref?: string; device?: string };
const isDeviceCode = (code: string) => /^(device_voice|no_voice_output)/.test(code);

const LANG_KEY = "nexora_voice_lang";
const voiceKey = (lang: VoiceLang) => `nexora_voice_${lang}`;

type Handlers = {
  context: VoiceSessionOptions["context"];
  onTurnStart: (s: TurnStart) => void;
  onTurnEnd: (t: TurnEnd) => void;
};

/**
 * Voice Mode. `open()` must be called from the tap/click handler itself: it creates the session
 * and unlocks audio synchronously (iOS). Closing the modal, unmounting the chat, navigating away
 * or hiding the page always ends the session and releases the microphone.
 */
export function useVoiceMode(uiLocale: string, handlers: Handlers) {
  const h = useRef(handlers);
  h.current = handlers;
  const session = useRef<VoiceSession | null>(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<VoiceState>("idle");
  const [config, setConfig] = useState<VoiceConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warning, setWarning] = useState<VoiceWarning | null>(null);
  const [status, setStatus] = useState<{ output: VoiceOutput; preparing: boolean }>({ output: "none", preparing: false });
  const [captions, setCaptions] = useState<{ user: string; assistant: string }>({ user: "", assistant: "" });
  const [lang, setLangState] = useState<VoiceLang>("en");
  const [voice, setVoiceState] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [ptt, setPtt] = useState(false);

  const close = useCallback(() => {
    session.current?.stop();
    session.current = null;
    setOpen(false);
    setState("idle");
    setError(null);
    setNotice(null);
    setWarning(null);
  }, []);

  const start = useCallback(() => {
    if (session.current && session.current.state !== "idle") return; // already running
    const savedLang = (localStorage.getItem(LANG_KEY) as VoiceLang | null) ?? (uiLocale === "ar" ? "ar" : "en");
    const l: VoiceLang = savedLang === "ar" ? "ar" : "en";
    const v = localStorage.getItem(voiceKey(l));
    setLangState(l);
    setVoiceState(v);
    setCaptions({ user: "", assistant: "" });
    setError(null);
    setNotice(null);
    setWarning(null);
    setMuted(false);
    const s = new VoiceSession({
      lang: l,
      voice: v,
      pushToTalk: ptt,
      context: () => h.current.context(),
      on: {
        state: (st) => {
          setState(st);
          if (st !== "error") setError(null);
        },
        config: setConfig,
        error: (code) => setError(code),
        warning: (code, ref) =>
          // A device-voice problem after a server speech failure is added to it, not shown instead of it.
          setWarning((w) => (isDeviceCode(code) && w && !isDeviceCode(w.code) ? { ...w, device: code } : { code, ref })),
        status: setStatus,
        caption: (role, text) => setCaptions((c) => (role === "user" ? { user: text, assistant: "" } : { ...c, assistant: text })),
        turnStart: (t) => h.current.onTurnStart(t),
        turnEnd: (t) => h.current.onTurnEnd(t),
        fallback: () => setNotice("voice.fallback"),
      },
    });
    session.current = s;
    s.start();
    setOpen(true);
  }, [uiLocale, ptt]);

  // Unmount / route change / tab closed: always release the microphone.
  useEffect(() => {
    const onHide = () => session.current?.stop();
    window.addEventListener("pagehide", onHide);
    window.addEventListener("popstate", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("popstate", onHide);
      session.current?.stop();
      session.current = null;
    };
  }, []);

  const setLang = (l: VoiceLang) => {
    localStorage.setItem(LANG_KEY, l);
    const v = localStorage.getItem(voiceKey(l));
    setLangState(l);
    setVoiceState(v);
    void session.current?.update({ lang: l, voice: v });
  };
  const setVoice = (v: string | null) => {
    if (v) localStorage.setItem(voiceKey(lang), v);
    else localStorage.removeItem(voiceKey(lang));
    setVoiceState(v);
    void session.current?.update({ voice: v });
  };

  const modal = open ? (
    <VoiceModal
      session={session}
      state={state}
      config={config}
      error={error}
      notice={notice}
      warning={warning}
      status={status}
      captions={captions}
      lang={lang}
      voice={voice}
      muted={muted}
      ptt={ptt}
      onLang={setLang}
      onVoice={setVoice}
      onMute={(m) => {
        setMuted(m);
        session.current?.setMuted(m);
      }}
      onPtt={(p) => {
        setPtt(p);
        session.current?.setPushToTalk(p);
      }}
      onRestart={start}
      onClose={close}
    />
  ) : null;

  return { start, close, open, state, modal };
}

function VoiceModal(p: {
  session: React.RefObject<VoiceSession | null>;
  state: VoiceState;
  config: VoiceConfig | null;
  error: string | null;
  notice: string | null;
  warning: VoiceWarning | null;
  status: { output: VoiceOutput; preparing: boolean };
  captions: { user: string; assistant: string };
  lang: VoiceLang;
  voice: string | null;
  muted: boolean;
  ptt: boolean;
  onLang: (l: VoiceLang) => void;
  onVoice: (v: string | null) => void;
  onMute: (m: boolean) => void;
  onPtt: (p: boolean) => void;
  onRestart: () => void;
  onClose: () => void;
}) {
  const { t, te } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const orb = useRef<HTMLDivElement>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  const endBtn = useRef<HTMLButtonElement>(null);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);

  // Orb + waveform driven by the real input/output levels, without React re-renders.
  useEffect(() => {
    const history: number[] = new Array(48).fill(0);
    let frame = 0;
    const loop = () => {
      const s = p.session.current;
      const snap = s?.snapshot();
      const lv = s?.levels() ?? { input: 0, output: 0 };
      const speaking = snap?.state === "speaking";
      const level = Math.min(1, (speaking ? lv.output : lv.input) * 6);
      if (orb.current) {
        orb.current.style.setProperty("--level", level.toFixed(3));
      }
      if (root.current && snap) {
        root.current.dataset.playing = String(snap.playing);
        root.current.dataset.transport = snap.transport ?? "";
        root.current.dataset.level = level.toFixed(2);
        root.current.dataset.output = snap.output;
        root.current.dataset.preparing = String(snap.preparing);
      }
      history.push(level);
      history.shift();
      const c = wave.current;
      const g = c?.getContext("2d");
      if (c && g) {
        const w = c.width;
        const hgt = c.height;
        g.clearRect(0, 0, w, hgt);
        g.fillStyle = speaking ? "rgba(167,139,250,.9)" : "rgba(255,255,255,.75)";
        const bw = w / history.length;
        history.forEach((v, i) => {
          const bh = Math.max(2, v * hgt);
          g.fillRect(i * bw + bw * 0.2, (hgt - bh) / 2, bw * 0.6, bh);
        });
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [p.session]);

  useEffect(() => {
    if (p.config?.tts !== "browser" || !("speechSynthesis" in window)) return;
    const load = () => setBrowserVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", load);
  }, [p.config?.tts]);

  useEffect(() => {
    endBtn.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") p.onClose();
      if (e.key === " " && p.ptt && !(e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        if (e.type === "keydown" && !e.repeat) p.session.current?.talkDown();
        if (e.type === "keyup") p.session.current?.talkUp();
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("keyup", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("keyup", onKey);
    };
  }, [p]);

  const voices = p.config?.tts === "browser"
    ? browserVoices.filter((v) => v.lang.toLowerCase().startsWith(p.lang)).map((v) => v.name)
    : p.config?.voices ?? [];
  const busy = p.state === "speaking" || p.state === "thinking";
  const stateLabel = p.state === "thinking" && p.status.preparing ? t("voice.preparing") : p.muted && p.state === "listening" ? t("voice.muted") : p.ptt && p.state === "listening" ? t("voice.holdToTalk") : t(`voice.state.${p.state}` as DictKey);

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={t("voice.title")}
      data-testid="voice-mode"
      data-state={p.state}
      className="voice-modal fixed inset-0 z-[60] flex flex-col text-white"
    >
      <div className="flex items-center justify-between gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="flex min-w-0 items-center gap-2">
          <div role="radiogroup" aria-label={t("voice.language")} className="flex rounded-full bg-white/10 p-0.5 text-sm">
            {(["en", "ar"] as const).map((l) => (
              <button key={l} type="button" role="radio" aria-checked={p.lang === l} onClick={() => p.onLang(l)}
                className={`rounded-full px-3 py-1 ${p.lang === l ? "bg-white text-neutral-900" : "text-white/75 hover:text-white"}`}>
                {l === "en" ? "English" : "العربية"}
              </button>
            ))}
          </div>
          {voices.length > 0 && (
            <select aria-label={t("voice.voice")} value={p.voice ?? ""} onChange={(e) => p.onVoice(e.target.value || null)}
              className="voice-select min-w-0 max-w-[40vw] truncate rounded-full bg-white/10 px-3 py-1.5 text-sm text-white">
              <option value="">{t("voice.defaultVoice")}</option>
              {voices.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          )}
        </div>
        <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-xs text-white/70" data-testid="voice-transport">
          {p.config ? (p.config.mode === "realtime" && p.session.current?.transport !== "turn" ? t("voice.realtime") : p.status.output === "device" || (p.status.output === "none" && p.config.tts === "browser") ? t("voice.browserVoice") : t("voice.aiVoice")) : "…"}
        </span>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6">
        <div ref={orb} className={`voice-orb is-${p.state}`} aria-hidden />
        <canvas ref={wave} width={240} height={40} className="h-10 w-60 opacity-80" aria-hidden />
        <div className="text-center" aria-live="polite">
          <div className="text-lg font-medium" data-testid="voice-state-label">{stateLabel}</div>
          {p.error && <div className="mt-2 max-w-md text-sm text-red-200" role="alert">{te(p.error)}</div>}
          {p.notice && !p.error && <div className="mt-2 max-w-md text-sm text-white/70">{t(p.notice as DictKey)}</div>}
          {p.warning && !p.error && (
            <div className="mt-2 max-w-md text-sm text-amber-200" role="status" data-testid="voice-warning" data-code={p.warning.code}>
              {te(p.warning.code)}
              {p.warning.device ? ` ${te(p.warning.device)}` : !isDeviceCode(p.warning.code) && ` ${t("voice.deviceVoiceNow")}`}
              {p.warning.ref && <span className="opacity-70"> (ref {p.warning.ref})</span>}
            </div>
          )}
        </div>
        <div className="w-full max-w-xl space-y-2 text-center" data-testid="voice-captions">
          {p.captions.user && <p className="line-clamp-2 text-sm text-white/60" dir="auto" data-role="user">{p.captions.user}</p>}
          {p.captions.assistant && <p className="line-clamp-4 text-base text-white/90" dir="auto" data-role="assistant">{p.captions.assistant}</p>}
        </div>
      </div>

      <div className="flex items-center justify-center gap-3 p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:gap-4">
        <button type="button" className="voice-ctl" aria-pressed={p.muted} aria-label={p.muted ? t("voice.unmute") : t("voice.mute")} title={p.muted ? t("voice.unmute") : t("voice.mute")} onClick={() => p.onMute(!p.muted)}>
          {p.muted ? <Icon.MicOff size={22} /> : <Icon.Mic size={22} />}
        </button>
        <button type="button" className="voice-ctl" aria-pressed={p.ptt} aria-label={t("voice.pushToTalk")} title={t("voice.pushToTalk")} onClick={() => p.onPtt(!p.ptt)}>
          <Icon.Hand size={22} />
        </button>
        {p.ptt ? (
          <button
            type="button"
            className="voice-ctl voice-talk"
            aria-label={t("voice.holdToTalk")}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); p.session.current?.talkDown(); }}
            onPointerUp={() => p.session.current?.talkUp()}
            onPointerCancel={() => p.session.current?.talkUp()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Icon.Mic size={26} />
          </button>
        ) : (
          <button type="button" className="voice-ctl" aria-label={t("voice.interrupt")} title={t("voice.interrupt")} disabled={!busy} onClick={() => p.session.current?.interrupt()}>
            <Icon.Stop size={18} />
          </button>
        )}
        {p.state === "idle" ? (
          <button type="button" className="voice-ctl" aria-label={t("voice.restart")} title={t("voice.restart")} onClick={p.onRestart}>
            <Icon.Wave size={22} />
          </button>
        ) : null}
        <button ref={endBtn} type="button" className="voice-ctl voice-end" aria-label={t("voice.end")} title={t("voice.end")} onClick={p.onClose}>
          <Icon.X size={24} />
        </button>
      </div>
    </div>
  );
}
