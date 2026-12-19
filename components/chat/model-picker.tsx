"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { editionLabel, useEditionRoute } from "../edition-picker";
import type { EditionId, PublicEdition } from "@/lib/editions";

type ModelOption = { id: string; name: string; provider: string };

/**
 * One header pill ("NEXORA 6.5 ⌄") that opens a popover with the edition and
 * the exact model. Provider names and fallback details are only shown inside
 * the popover, so the header stays a single uncluttered row.
 */
export function ModelPicker({ editions, edition, onEdition, models, modelId, onModel, fallbackModel, disabled }: {
  editions: PublicEdition[];
  edition: EditionId;
  onEdition: (id: EditionId) => void;
  models: ModelOption[];
  modelId: string | null;
  onModel: (id: string) => void;
  fallbackModel: string | null;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const route = useEditionRoute();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const model = models.find((m) => m.id === modelId);
  const hasEditions = editions.length > 0;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    ref.current?.querySelector<HTMLElement>("[role=menuitemradio][aria-checked=true]")?.focus();
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    const els = Array.from(ref.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    if (e.key === "Escape") { setOpen(false); btn.current?.focus(); }
    if (e.key === "Tab") setOpen(false);
  };

  const pick = (fn: () => void) => { fn(); setOpen(false); btn.current?.focus(); };
  const label = `${t("chat.model")}: ${hasEditions ? editionLabel(edition) : t("app.name")}${model ? ` · ${model.name}` : ""}`;

  return (
    <div className="relative" ref={ref} onKeyDown={onKey}>
      <button
        ref={btn}
        type="button"
        className="flex h-9 items-center gap-1 whitespace-nowrap rounded-xl px-3 text-[1.02rem] font-semibold text-fg transition hover:bg-hover disabled:opacity-60"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-model-id={modelId ?? ""}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <bdi>NEXORA{hasEditions && <span className="ms-1 font-medium text-muted">{edition}</span>}</bdi>
        <Icon.Chevron size={16} className={`text-subtle transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="fixed inset-x-3 top-14 z-40 max-h-[70vh] overflow-y-auto rounded-2xl border border-line bg-elev p-1.5 shadow-2xl sm:absolute sm:inset-x-auto sm:left-1/2 sm:top-full sm:mt-1 sm:w-80 sm:-translate-x-1/2"
        >
          {hasEditions && (
            <>
              <div className="px-3 pb-1 pt-2 text-xs font-medium text-subtle">{t("edition.label")}</div>
              {editions.map((e) => (
                <Option
                  key={e.id}
                  checked={e.id === edition}
                  title={editionLabel(e.id)}
                  detail={route(e, fallbackModel)}
                  onSelect={() => pick(() => onEdition(e.id))}
                />
              ))}
              <div className="my-1.5 h-px bg-line" role="separator" />
            </>
          )}
          <div className="px-3 pb-1 pt-1 text-xs font-medium text-subtle">{t("chat.model")}</div>
          {models.map((m) => (
            <Option key={m.id} checked={m.id === modelId} title={m.name} detail={m.provider} onSelect={() => pick(() => onModel(m.id))} />
          ))}
        </div>
      )}
    </div>
  );
}

function Option({ checked, title, detail, onSelect }: { checked: boolean; title: string; detail: string; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={onSelect}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-start hover:bg-hover focus:bg-hover focus:outline-none"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium"><bdi>{title}</bdi></span>
        <span className="block text-xs leading-snug text-muted"><bdi>{detail}</bdi></span>
      </span>
      <span className={`shrink-0 text-accent ${checked ? "" : "invisible"}`}><Icon.Check size={16} /></span>
    </button>
  );
}
