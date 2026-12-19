"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { Spinner } from "../ui";
import { createRecognition, recognitionSupported } from "@/lib/client/speech";
import { LOCALE_BCP47 } from "@/lib/i18n/config";
import type { FileMeta } from "@/lib/types";

type Props = {
  busy: boolean;
  disabled: boolean;
  attachments: FileMeta[];
  uploading: string[];
  canAttach: boolean;
  canReason: boolean;
  canSearch: boolean;
  canImage: boolean;
  canVoice: boolean;
  reasoning: boolean;
  webSearch: boolean;
  imageMode: boolean;
  onReasoning: (v: boolean) => void;
  onWebSearch: (v: boolean) => void;
  onImageMode: (v: boolean) => void;
  onFiles: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onError: (code: string) => void;
  prefill: string | null;
  /** When false, Enter inserts a new line and Ctrl/Cmd + Enter sends. */
  enterToSend: boolean;
};

export function Composer(p: Props) {
  const { t, locale } = useI18n();
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [voiceOk, setVoiceOk] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const recRef = useRef<ReturnType<typeof createRecognition>>(null);
  const baseText = useRef("");

  useEffect(() => setVoiceOk(recognitionSupported()), []);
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
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);

  const submit = () => {
    if (p.busy || p.disabled) return;
    if (!text.trim() && !p.attachments.length) return;
    if (p.uploading.length) return;
    recRef.current?.stop();
    p.onSend(text.trim());
    setText("");
  };

  const toggleVoice = () => {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const rec = createRecognition(LOCALE_BCP47[locale]);
    if (!rec) return p.onError("voice_unsupported");
    baseText.current = text ? text + " " : "";
    rec.onresult = (e) => {
      let finalText = "";
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      setText(baseText.current + finalText + interim);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    rec.start();
    setListening(true);
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length && p.canAttach) {
      e.preventDefault();
      p.onFiles(files);
    }
  };

  return (
    <div
      className="no-print relative"
      onDragOver={(e) => { if (p.canAttach) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (p.canAttach) p.onFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {dragging && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-elev/90 text-sm font-medium">
          {t("chat.dropFiles")}
        </div>
      )}
      <div className="composer-card px-2 pb-2 pt-1.5">
        {(p.attachments.length > 0 || p.uploading.length > 0) && (
          <ul className="flex flex-wrap gap-2 p-1" aria-live="polite">
            {p.attachments.map((f) => (
              <li key={f.id} className="flex items-center gap-1.5 rounded-lg border border-line bg-soft py-1 pe-1 ps-2 text-xs">
                {f.kind === "image" ? <Icon.Image size={14} /> : <Icon.File size={14} />}
                <span className="max-w-40 truncate" dir="auto">{f.filename}</span>
                {f.text_truncated && <span title={t("chat.truncated")} className="text-warning">⚠</span>}
                <button className="rounded p-0.5 hover:bg-hover" onClick={() => p.onRemoveAttachment(f.id)} aria-label={`${t("chat.removeAttachment")}: ${f.filename}`}>
                  <Icon.X size={12} />
                </button>
              </li>
            ))}
            {p.uploading.map((name) => (
              <li key={name} className="flex items-center gap-1.5 rounded-lg border border-line bg-soft px-2 py-1 text-xs text-muted">
                <Spinner /> <span className="max-w-40 truncate">{name}</span>
              </li>
            ))}
          </ul>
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
          placeholder={listening ? t("chat.listening") : p.imageMode ? t("chat.imagePlaceholder") : t("chat.placeholder")}
          aria-label={p.imageMode ? t("chat.imagePlaceholder") : t("chat.placeholder")}
          enterKeyHint={p.enterToSend ? "send" : "enter"}
          className="bidi-plain block max-h-60 w-full resize-none bg-transparent px-3 py-2.5 text-[1rem] leading-relaxed outline-none placeholder:text-subtle"
        />
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-0.5">
            {p.canAttach && !p.imageMode && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  accept=".pdf,.docx,.txt,.md,.csv,.tsv,.json,.xml,.yaml,.yml,.html,.css,.js,.ts,.tsx,.jsx,.py,.java,.c,.cpp,.h,.cs,.go,.rs,.rb,.php,.swift,.kt,.sql,.sh,.log,.png,.jpg,.jpeg,.gif,.webp"
                  onChange={(e) => {
                    p.onFiles(Array.from(e.target.files ?? []));
                    e.target.value = "";
                  }}
                />
                <button type="button" className="icon-btn" onClick={() => fileInput.current?.click()} aria-label={t("chat.attach")} title={t("chat.attach")}>
                  <Icon.Paperclip />
                </button>
              </>
            )}
            {p.canReason && !p.imageMode && (
              <button type="button" className={`icon-btn ${p.reasoning ? "!w-auto gap-1.5 rounded-full px-2.5 text-xs" : ""}`} aria-pressed={p.reasoning} onClick={() => p.onReasoning(!p.reasoning)} aria-label={t("chat.reasoning")} title={t("chat.reasoning")}>
                <Icon.Brain size={17} /> {p.reasoning && <span className="hidden sm:inline">{t("chat.reasoning")}</span>}
              </button>
            )}
            {p.canSearch && !p.imageMode && (
              <button type="button" className={`icon-btn ${p.webSearch ? "!w-auto gap-1.5 rounded-full px-2.5 text-xs" : ""}`} aria-pressed={p.webSearch} onClick={() => p.onWebSearch(!p.webSearch)} aria-label={t("chat.webSearch")} title={t("chat.webSearch")}>
                <Icon.Globe size={17} /> {p.webSearch && <span className="hidden sm:inline">{t("chat.webSearch")}</span>}
              </button>
            )}
            {p.canImage && (
              <button type="button" className={`icon-btn ${p.imageMode ? "!w-auto gap-1.5 rounded-full px-2.5 text-xs" : ""}`} aria-pressed={p.imageMode} onClick={() => p.onImageMode(!p.imageMode)} aria-label={t("chat.createImage")} title={t("chat.createImage")}>
                <Icon.Image size={17} /> {p.imageMode && <span className="hidden sm:inline">{t("chat.createImage")}</span>}
              </button>
            )}
          </div>
          <div className="flex items-center gap-1">
            {p.canVoice && voiceOk && (
              <button type="button" className="icon-btn" aria-pressed={listening} onClick={toggleVoice} aria-label={t("chat.voiceInput")} title={t("chat.voiceInput")}>
                <Icon.Mic />
              </button>
            )}
            {p.busy ? (
              <button type="button" className="stop-ring icon-btn !h-9 !w-9 !rounded-full !bg-fg !text-bg" onClick={p.onStop} aria-label={t("chat.stop")} title={t("chat.stop")}>
                <Icon.Stop size={14} />
              </button>
            ) : (
              <button
                type="button"
                className="icon-btn brand-gradient !h-9 !w-9 !rounded-full !text-white shadow-sm transition disabled:cursor-not-allowed disabled:!bg-none disabled:!bg-hover disabled:!text-subtle disabled:shadow-none"
                onClick={submit}
                disabled={p.disabled || p.uploading.length > 0 || (!text.trim() && !p.attachments.length)}
                aria-label={t("chat.send")}
                title={t("chat.send")}
              >
                <Icon.ArrowUp size={18} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
