"use client";

/* Browser speech APIs (Web Speech). Features are shown only where the browser supports them. */

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

export function recognitionSupported(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as Record<string, unknown>).SpeechRecognition || (window as unknown as Record<string, unknown>).webkitSpeechRecognition);
}

export function synthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function createRecognition(lang: string): Recognition | null {
  const w = window as unknown as Record<string, new () => Recognition>;
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) return null;
  const r = new Ctor();
  r.lang = lang;
  r.interimResults = true;
  r.continuous = true;
  return r;
}

/** Strip Markdown so speech reads naturally. */
export function speakableText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/[#>*_~|]+/g, " ")
    .replace(/\[(\d+)\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function speak(text: string, lang: string, onEnd: () => void) {
  const synth = window.speechSynthesis;
  synth.cancel();
  // Long texts are split into sentences; some engines stop after ~200 characters per utterance.
  const chunks = speakableText(text).match(/[^.!?。！？؟\n]+[.!?。！？؟]?/g) ?? [];
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
  chunks.forEach((c, i) => {
    const u = new SpeechSynthesisUtterance(c.trim());
    u.lang = lang;
    if (voice) u.voice = voice;
    if (i === chunks.length - 1) u.onend = onEnd;
    u.onerror = () => onEnd();
    synth.speak(u);
  });
  if (!chunks.length) onEnd();
}

export function stopSpeaking() {
  if (synthesisSupported()) window.speechSynthesis.cancel();
}
