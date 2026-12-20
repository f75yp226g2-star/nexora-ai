"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "./i18n-provider";
import { Icon } from "./icons";
import { api } from "@/lib/client/api";
import { LOCALES, LOCALE_COOKIE, LOCALE_NAMES, type Locale } from "@/lib/i18n/config";

/** Accessible modal dialog: focus moves in, Escape closes, focus is trapped and restored. */
export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const { t } = useI18n();
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusables = () => Array.from(el?.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])") ?? []).filter((x) => !x.hasAttribute("disabled"));
    (focusables()[1] ?? focusables()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const f = focusables();
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} className={`card w-full ${wide ? "max-w-2xl" : "max-w-md"} max-h-[90vh] overflow-y-auto p-5 shadow-2xl`}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={id} className="text-lg font-semibold">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label={t("common.close")}><Icon.X /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean; icon?: React.ReactNode } | "separator";

/** Dropdown menu with keyboard support (arrows, Enter, Escape). */
export function Menu({ label, items, trigger, align = "end", up, triggerClassName = "", className = "", note }: { label: string; items: MenuItem[]; trigger: React.ReactNode; align?: "start" | "end"; up?: boolean; triggerClassName?: string; className?: string; /** Read-only line shown at the top of the open menu. */ note?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  // Keep the open menu inside the viewport (small phones, RTL): nudge it sideways if needed.
  useLayoutEffect(() => {
    if (!open) return setShift(0);
    const el = menuRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const margin = 8;
    if (r.right > vw - margin) setShift(vw - margin - r.right);
    else if (r.left < margin) setShift(margin - r.left);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    const els = Array.from(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    if (e.key === "Escape") { setOpen(false); btn.current?.focus(); }
    if (e.key === "Tab") setOpen(false);
  };
  return (
    <div className={`relative ${className}`} ref={ref} onKeyDown={onKey}>
      <button ref={btn} type="button" className={`icon-btn ${triggerClassName}`} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {trigger}
      </button>
      {open && (
        <div ref={menuRef} role="menu" style={shift ? { transform: `translateX(${shift}px)` } : undefined} className={`absolute z-40 min-w-48 max-w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-elev p-1 shadow-xl ${align === "end" ? "end-0" : "start-0"} ${up ? "bottom-full mb-1" : "top-full mt-1"}`}>
          {note && <div className="break-words px-3 pb-1.5 pt-1 text-xs text-subtle" role="presentation" dir="auto">{note}</div>}
          {items.map((it, i) =>
            it === "separator" ? (
              <div key={i} className="my-1 h-px bg-line" role="separator" />
            ) : (
              <button
                key={i}
                role="menuitem"
                type="button"
                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm hover:bg-hover focus:bg-hover focus:outline-none ${it.danger ? "text-danger" : ""}`}
                onClick={() => { setOpen(false); it.onSelect(); }}
              >
                {it.icon}
                {it.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div>
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {description && <p className="text-xs text-muted">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? "bg-accent" : "bg-hover"} disabled:opacity-50`}
      >
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? "start-[22px]" : "start-0.5"}`} />
      </button>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Alert({ kind = "error", children }: { kind?: "error" | "success" | "info" | "warning"; children: React.ReactNode }) {
  const color = { error: "var(--danger)", success: "var(--success)", info: "var(--accent)", warning: "var(--warning)" }[kind];
  return (
    <div role={kind === "error" ? "alert" : "status"} className="rounded-xl border px-3 py-2 text-sm" style={{ borderColor: `color-mix(in srgb, ${color} 45%, transparent)`, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
      {children}
    </div>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return <span className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} aria-hidden />;
}

/** Language picker. Saves to the account when signed in, otherwise to a cookie. */
export function LanguageSelect({ signedIn, className = "" }: { signedIn: boolean; className?: string }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const change = async (l: Locale) => {
    if (signedIn) await api("/api/account", { method: "PATCH", json: { locale: l } }).catch(() => {});
    document.cookie = `${LOCALE_COOKIE}=${l}; path=/; max-age=${365 * 86400}; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
    router.refresh();
  };
  return (
    <select aria-label={t("common.language")} className={`input !w-auto !py-1.5 text-sm ${className}`} value={locale} onChange={(e) => change(e.target.value as Locale)}>
      {LOCALES.map((l) => (
        <option key={l} value={l} lang={l}>{LOCALE_NAMES[l]}</option>
      ))}
    </select>
  );
}

export function ThemeToggle({ signedIn }: { signedIn: boolean }) {
  const { t } = useI18n();
  const toggle = async () => {
    const html = document.documentElement;
    const current = html.dataset.theme === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : html.dataset.theme;
    const next = current === "dark" ? "light" : "dark";
    html.dataset.theme = next;
    document.cookie = `nexora_theme=${next}; path=/; max-age=${365 * 86400}; samesite=lax`;
    if (signedIn) await api("/api/account", { method: "PATCH", json: { theme: next } }).catch(() => {});
  };
  return (
    <button type="button" className="icon-btn" onClick={toggle} aria-label={t("common.theme")} title={t("common.theme")}>
      <span className="hidden [[data-theme=dark]_&]:inline"><Icon.Sun /></span>
      <span className="[[data-theme=dark]_&]:hidden"><Icon.Moon /></span>
    </button>
  );
}
