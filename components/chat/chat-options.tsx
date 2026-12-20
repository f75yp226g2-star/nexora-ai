"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { ModelOptions, useModelLabel, type ModelChoice } from "./model-picker";

type ExportItem = { label: string; onSelect: () => void };

/**
 * The header's "•••" menu: model / edition (VEXORA 3.5 …), temporary chat and export.
 * Model choice opens as a second page inside the same popover, like the mobile apps.
 */
export function ChatOptions({ choice, showModel, modelDisabled, temporary, exports }: {
  choice: ModelChoice;
  showModel: boolean;
  modelDisabled?: boolean;
  /** Present only when a temporary chat can be started (new chat, history on). */
  temporary?: { on: boolean; toggle: () => void };
  exports: ExportItem[];
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"main" | "model">("main");
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const { title, model, label } = useModelLabel(choice);

  const close = (focus = true) => {
    setOpen(false);
    setView("main");
    if (focus) btn.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) {
        setOpen(false);
        setView("main");
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  // Focus the checked choice (model page) or the first item whenever a page opens.
  useEffect(() => {
    if (!open) return;
    const root = ref.current?.querySelector("[role=menu]");
    const el = root?.querySelector<HTMLElement>("[role=menuitemradio][aria-checked=true]") ?? root?.querySelector<HTMLElement>("[role^=menuitem]");
    el?.focus();
  }, [open, view]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) return;
    const els = Array.from(ref.current?.querySelectorAll<HTMLElement>("[role=menu] [role^=menuitem]:not(:disabled)") ?? []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    if (e.key === "Escape") {
      e.preventDefault();
      if (view === "model") setView("main");
      else close();
    }
    if (e.key === "Tab") close(false);
  };

  const item = "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start text-sm hover:bg-hover focus:bg-hover focus:outline-none disabled:opacity-50";

  return (
    <div className="flex" ref={ref} onKeyDown={onKey}>
      <button
        ref={btn}
        type="button"
        className="glass-icon"
        aria-label={t("chat.options")}
        title={t("chat.options")}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="chat-options"
        data-model-id={choice.modelId ?? ""}
        data-edition={choice.editions.length > 0 ? choice.edition : ""}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon.Dots size={20} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={view === "model" ? label : t("chat.options")}
          className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+3.75rem)] z-40 max-h-[70vh] overflow-y-auto rounded-2xl border border-line bg-elev p-1.5 shadow-2xl sm:absolute sm:inset-x-auto sm:end-0 sm:top-full sm:mt-2 sm:w-80"
        >
          {view === "main" ? (
            <>
              {showModel && (
                <button type="button" role="menuitem" className={item} aria-label={label} aria-haspopup="menu" data-model-id={choice.modelId ?? ""} disabled={modelDisabled} onClick={() => setView("model")}>
                  <Icon.Sparkle size={18} className="shrink-0 text-accent" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold"><bdi>{title}</bdi></span>
                    {model && <span className="block truncate text-xs text-muted"><bdi>{model.name}</bdi></span>}
                  </span>
                  <Icon.Chevron size={16} className="shrink-0 text-subtle ltr:-rotate-90 rtl:rotate-90" />
                </button>
              )}
              {temporary && (
                <button type="button" role="menuitemcheckbox" aria-checked={temporary.on} className={item} onClick={() => { temporary.toggle(); close(); }} title={t("chat.temporaryHelp")}>
                  <Icon.Ghost size={18} className={`shrink-0 ${temporary.on ? "text-accent" : "text-muted"}`} />
                  <span className="flex-1">{t("chat.temporary")}</span>
                  <span aria-hidden className={`relative h-5 w-9 shrink-0 rounded-full transition ${temporary.on ? "bg-accent" : "bg-hover"}`}>
                    <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${temporary.on ? "end-0.5" : "start-0.5"}`} />
                  </span>
                </button>
              )}
              {exports.length > 0 && (
                <>
                  {(showModel || temporary) && <div className="my-1 h-px bg-line" role="separator" />}
                  {exports.map((x) => (
                    <button key={x.label} type="button" role="menuitem" className={item} onClick={() => { close(); x.onSelect(); }}>
                      <Icon.Download size={18} className="shrink-0 text-muted" />
                      <span className="flex-1">{x.label}</span>
                    </button>
                  ))}
                </>
              )}
              {!showModel && !temporary && exports.length === 0 && <p className="px-3 py-2.5 text-sm text-muted">{t("chat.noOptions")}</p>}
            </>
          ) : (
            <>
              <button type="button" role="menuitem" className={`${item} text-muted`} onClick={() => setView("main")}>
                <Icon.Chevron size={16} className="shrink-0 ltr:rotate-90 rtl:-rotate-90" />
                <span className="flex-1">{t("common.back")}</span>
              </button>
              <ModelOptions {...choice} onPicked={() => close()} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
