"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { Spinner } from "../ui";
import { synthesisSupported } from "@/lib/client/speech";
import { useMicrophone } from "./use-microphone";
import { LOCALE_BCP47 } from "@/lib/i18n/config";
import { ACCEPT_ATTR } from "@/lib/upload-rules";
import type { FileMeta } from "@/lib/types";

export type Uploading = { id: string; name: string };

type Props = {
  busy: boolean;
  disabled: boolean;
  attachments: FileMeta[];
  uploading: Uploading[];
  /** Feature switched on by the admin (the + menu shows the item). */
  canAttach: boolean;
  canReason: boolean;
  /** Web search feature on; `searchReady` says whether the selected model can use it. */
  showSearch: boolean;
  searchReady: boolean;
  /** Image generation feature on; `imageReady` says whether an image model is enabled. */
  showImage: boolean;
  imageReady: boolean;
  canVoice: boolean;
  reasoning: boolean;
  webSearch: boolean;
  imageMode: boolean;
  onReasoning: (v: boolean) => void;
  onWebSearch: (v: boolean) => void;
  onImageMode: (v: boolean) => void;
  onFiles: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  /** `voice`: sent from voice mode, so the reply is read aloud. */
  onSend: (text: string, opts?: { voice?: boolean }) => void;
  onStop: () => void;
  onError: (code: string) => void;
  /** Selected chat model; recordings are transcribed by its provider when no speech engine exists. */
  modelId: string | null;
  prefill: string | null;
  /** When false, Enter inserts a new line and Ctrl/Cmd + Enter sends. */
  enterToSend: boolean;
};

export function Composer(p: Props) {
  const { t, locale } = useI18n();
  const [text, setText] = useState("");
  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [speakOk, setSpeakOk] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const plusRef = useRef<HTMLButtonElement>(null);
  /** Text that was in the box when dictation started; the transcript is appended to it. */
  const baseText = useRef("");
  /** Guards against double submits (double tap, Enter + click) until the parent reports busy. */
  const sending = useRef(false);

  useEffect(() => {
    setSpeakOk(synthesisSupported());
  }, []);
  useEffect(() => {
    if (!p.busy) sending.current = false;
  }, [p.busy]);
  useEffect(() => {
    if (p.prefill !== null) {
      setText(p.prefill);
      ta.current?.focus();
    }
  }, [p.prefill]);
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  // Close the + menu on outside click / Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent | TouchEvent) => {
      if (!menuRef.current?.contains(e.target as Node) && !plusRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("touchstart", onDoc, { passive: true });
    menuRef.current?.querySelector<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])")?.focus();
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("touchstart", onDoc);
    };
  }, [menuOpen]);

  const hasContent = Boolean(text.trim()) || p.attachments.length > 0;
  const canSubmit = !p.busy && !p.disabled && hasContent && p.uploading.length === 0;

  const submit = (opts?: { voice?: boolean }, override?: string) => {
    const value = (override ?? text).trim();
    if (sending.current || p.busy || p.disabled || p.uploading.length) return;
    if (!value && !p.attachments.length) return;
    sending.current = true;
    mic.cancel();
    p.onSend(value, opts);
    setText("");
  };

  const mic = useMicrophone({
    lang: LOCALE_BCP47[locale],
    modelId: p.modelId,
    onTranscript: (heard) => setText(baseText.current + heard),
    onFinal: (heard, mode) => {
      if (mode === "voice") submit({ voice: true }, heard);
      else setText(baseText.current + heard);
    },
    onError: p.onError,
  });
  const listening = mic.state === "listening" || mic.state === "processing" ? mic.mode : null;

  const toggleMic = (mode: "dictate" | "voice") => {
    if (mic.state === "idle" || mic.state === "error") baseText.current = mode === "dictate" && text.trim() ? text.replace(/\s*$/, " ") : "";
    mic.start(mode);
  };

  /** Circular mic button classes for the current state (ring only while listening). */
  const micClass = (mode: "dictate" | "voice") =>
    mic.mode !== mode ? "" : mic.state === "listening" ? "is-listening" : mic.state === "processing" ? "is-processing" : mic.state === "error" ? "is-error" : "";

  const onPaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length && p.canAttach) {
      e.preventDefault();
      p.onFiles(files);
    }
  };

  type Item = { key: string; icon: React.ReactNode; label: string; hint?: string; checked?: boolean; disabled?: boolean; onSelect: () => void };
  const items: Item[] = [];
  if (p.canAttach) {
    items.push({
      key: "attach", icon: <Icon.Paperclip size={18} />, label: t("chat.attach"),
      hint: p.imageMode ? t("chat.attachOffInImageMode") : undefined, disabled: p.imageMode,
      onSelect: () => fileInput.current?.click(),
    });
  }
  if (p.showSearch) {
    items.push({
      key: "search", icon: <Icon.Globe size={18} />, label: t("chat.webSearch"), checked: p.webSearch && p.searchReady,
      hint: !p.searchReady ? t("chat.searchUnavailable") : p.imageMode ? t("chat.searchOffInImageMode") : undefined,
      disabled: !p.searchReady || p.imageMode,
      onSelect: () => p.onWebSearch(!p.webSearch),
    });
  }
  if (p.showImage) {
    items.push({
      key: "image", icon: <Icon.Image size={18} />, label: t("chat.createImage"), checked: p.imageMode,
      hint: p.imageReady ? undefined : t("chat.imageNotConfigured"),
      onSelect: () => p.onImageMode(!p.imageMode),
    });
  }
  if (p.canReason) {
    items.push({
      key: "reason", icon: <Icon.Brain size={18} />, label: t("chat.reasoning"), checked: p.reasoning,
      disabled: p.imageMode, onSelect: () => p.onReasoning(!p.reasoning),
    });
  }

  const onMenuKey = (e: React.KeyboardEvent) => {
    const els = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])") ?? []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    if (e.key === "Escape") { setMenuOpen(false); plusRef.current?.focus(); }
    if (e.key === "Tab") setMenuOpen(false);
  };

  const activeTools = [
    p.imageMode && { key: "image", icon: <Icon.Image size={14} />, label: t("chat.createImage"), off: () => p.onImageMode(false) },
    p.webSearch && p.searchReady && !p.imageMode && { key: "search", icon: <Icon.Globe size={14} />, label: t("chat.webSearch"), off: () => p.onWebSearch(false) },
    p.reasoning && p.canReason && !p.imageMode && { key: "reason", icon: <Icon.Brain size={14} />, label: t("chat.reasoning"), off: () => p.onReasoning(false) },
  ].filter(Boolean) as { key: string; icon: React.ReactNode; label: string; off: () => void }[];

  const voiceMode = p.canVoice && mic.supported && speakOk;
  const placeholder = mic.state === "processing" ? t("chat.transcribing") : listening ? t("chat.listening") : p.imageMode ? t("chat.imagePlaceholder") : t("chat.placeholder");

  return (
    <div
      className="no-print relative"
      onDragOver={(e) => { if (p.canAttach && !p.imageMode) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (p.canAttach && !p.imageMode) p.onFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {dragging && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-[1.6rem] border-2 border-dashed border-accent bg-elev/90 text-sm font-medium">
          {t("chat.dropFiles")}
        </div>
      )}
      {p.canAttach && (
        <input
          ref={fileInput}
          type="file"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          accept={ACCEPT_ATTR}
          data-testid="file-input"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) p.onFiles(files);
          }}
        />
      )}

      {menuOpen && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={t("chat.tools")}
          onKeyDown={onMenuKey}
          className="absolute bottom-full start-0 z-40 mb-2 w-[min(18rem,calc(100vw-2rem))] rounded-2xl border border-line bg-elev p-1.5 shadow-xl"
        >
          {items.map((it) => (
            <button
              key={it.key}
              type="button"
              role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={it.checked === undefined ? undefined : it.checked}
              aria-disabled={it.disabled || undefined}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start text-sm focus:outline-none ${it.disabled ? "cursor-not-allowed opacity-60" : "hover:bg-hover focus:bg-hover"}`}
              onClick={() => {
                if (it.disabled) return;
                setMenuOpen(false);
                it.onSelect();
              }}
            >
              <span className="text-muted">{it.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block">{it.label}</span>
                {it.hint && <span className="block text-xs text-subtle">{it.hint}</span>}
              </span>
              {it.checked && <Icon.Check size={16} className="text-accent" />}
            </button>
          ))}
        </div>
      )}

      <div className="composer-card p-1.5">
        {(p.attachments.length > 0 || p.uploading.length > 0 || activeTools.length > 0) && (
          <ul className="flex flex-wrap gap-1.5 px-1.5 pb-1 pt-1" aria-live="polite">
            {activeTools.map((tool) => (
              <li key={tool.key} className="flex items-center gap-1 rounded-full bg-accent/10 py-1 pe-1 ps-2.5 text-xs font-medium text-accent">
                {tool.icon}
                <span>{tool.label}</span>
                <button type="button" className="rounded-full p-0.5 hover:bg-accent/15" onClick={tool.off} aria-label={`${t("chat.turnOff")}: ${tool.label}`}>
                  <Icon.X size={12} />
                </button>
              </li>
            ))}
            {p.attachments.map((f) => (
              <li key={f.id} className="flex items-center gap-1.5 rounded-lg border border-line bg-soft py-1 pe-1 ps-2 text-xs">
                {f.kind === "image" ? <Icon.Image size={14} /> : <Icon.File size={14} />}
                <span className="max-w-36 truncate" dir="auto">{f.filename}</span>
                {f.text_truncated && <span title={t("chat.truncated")} className="text-warning">⚠</span>}
                <button type="button" className="rounded p-0.5 hover:bg-hover" onClick={() => p.onRemoveAttachment(f.id)} aria-label={`${t("chat.removeAttachment")}: ${f.filename}`}>
                  <Icon.X size={12} />
                </button>
              </li>
            ))}
            {p.uploading.map((u) => (
              <li key={u.id} className="flex items-center gap-1.5 rounded-lg border border-line bg-soft px-2 py-1 text-xs text-muted">
                <Spinner /> <span className="max-w-36 truncate" dir="auto">{u.name}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-1">
          {items.length > 0 && (
            <button
              ref={plusRef}
              type="button"
              className={`icon-btn !h-10 !w-10 shrink-0 !rounded-full ${menuOpen ? "bg-hover" : ""}`}
              aria-label={t("chat.tools")}
              title={t("chat.tools")}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              disabled={p.disabled}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Icon.Plus size={20} className={`transition-transform ${menuOpen ? "rotate-45" : ""}`} />
            </button>
          )}
          <textarea
            ref={ta}
            rows={1}
            dir="auto"
            value={text}
            disabled={p.disabled}
            onChange={(e) => setText(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                const modifier = e.ctrlKey || e.metaKey;
                if (p.enterToSend || modifier) {
                  e.preventDefault();
                  submit();
                }
              }
              if (e.key === "Escape" && p.busy) p.onStop();
            }}
            placeholder={placeholder}
            aria-label={p.imageMode ? t("chat.imagePlaceholder") : t("chat.placeholder")}
            enterKeyHint={p.enterToSend ? "send" : "enter"}
            className="bidi-plain block max-h-[200px] min-w-0 flex-1 resize-none self-center bg-transparent px-1.5 py-2 text-[1rem] leading-relaxed outline-none placeholder:text-subtle"
          />
          {p.canVoice && (
            <button
              type="button"
              className={`mic-btn icon-btn !h-10 !w-10 shrink-0 ${micClass("dictate")}`}
              data-mic-state={mic.mode === "dictate" ? mic.state : "idle"}
              aria-pressed={listening === "dictate"}
              aria-busy={mic.mode === "dictate" && mic.state === "processing"}
              onClick={() => toggleMic("dictate")}
              disabled={p.disabled || listening === "voice" || (mic.mode === "dictate" && mic.state === "processing")}
              aria-label={mic.mode === "dictate" && mic.state === "processing" ? t("chat.transcribing") : listening === "dictate" ? t("chat.stopListening") : t("chat.voiceInput")}
              title={mic.mode === "dictate" && mic.state === "processing" ? t("chat.transcribing") : listening === "dictate" ? t("chat.stopListening") : t("chat.voiceInput")}
            >
              {mic.mode === "dictate" && mic.state === "listening" && <span className="mic-ring" aria-hidden />}
              {mic.mode === "dictate" && mic.state === "processing" ? <Spinner /> : <Icon.Mic size={19} />}
            </button>
          )}
          {p.busy ? (
            <button type="button" className="stop-ring icon-btn !h-10 !w-10 shrink-0 !rounded-full !bg-fg !text-bg" onClick={p.onStop} aria-label={t("chat.stop")} title={t("chat.stop")}>
              <Icon.Stop size={14} />
            </button>
          ) : !hasContent && voiceMode && !p.imageMode ? (
            <button
              type="button"
              className={`mic-btn mic-btn-solid icon-btn !h-10 !w-10 shrink-0 ${micClass("voice")}`}
              data-mic-state={mic.mode === "voice" ? mic.state : "idle"}
              onClick={() => toggleMic("voice")}
              disabled={p.disabled || listening === "dictate" || (mic.mode === "voice" && mic.state === "processing")}
              aria-pressed={listening === "voice"}
              aria-busy={mic.mode === "voice" && mic.state === "processing"}
              aria-label={listening === "voice" ? t("chat.stopListening") : t("chat.voiceMode")}
              title={listening === "voice" ? t("chat.stopListening") : t("chat.voiceMode")}
            >
              {mic.mode === "voice" && mic.state === "listening" && <span className="mic-ring" aria-hidden />}
              {mic.mode === "voice" && mic.state === "processing" ? <Spinner /> : <Icon.Wave size={18} />}
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn brand-gradient !h-10 !w-10 shrink-0 !rounded-full !text-white shadow-sm transition disabled:cursor-not-allowed disabled:!bg-none disabled:!bg-hover disabled:!text-subtle disabled:shadow-none"
              onClick={() => submit()}
              disabled={!canSubmit}
              aria-label={p.uploading.length ? t("chat.waitUpload") : t("chat.send")}
              title={p.uploading.length ? t("chat.waitUpload") : t("chat.send")}
            >
              {p.uploading.length ? <Spinner /> : <Icon.ArrowUp size={18} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
