// Small inline SVG icon set (no external requests; inherits currentColor).
type P = { className?: string; size?: number };
const base = (size = 18) => ({
  width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true,
});

export const Icon = {
  Plus: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M12 5v14M5 12h14" /></svg>,
  ArrowUp: (p: P) => <svg {...base(p.size)} strokeWidth={2.2} className={p.className}><path d="M12 19V5M6 11l6-6 6 6" /></svg>,
  SidebarToggle: (p: P) => <svg {...base(p.size)} className={p.className}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></svg>,
  NewChat: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M12 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v5" /><path d="M14.5 19.5 21 13l-2-2-6.5 6.5-.5 2.5 2.5-.5Z" /></svg>,
  Send: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M5 12h14M13 6l6 6-6 6" /></svg>,
  Stop: (p: P) => <svg {...base(p.size)} className={p.className}><rect x="6" y="6" width="12" height="12" rx="2" /></svg>,
  Paperclip: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M21 11.5 12.5 20a5 5 0 0 1-7-7L14 4.5a3.5 3.5 0 0 1 5 5L10.5 18a2 2 0 0 1-3-3L15 7.5" /></svg>,
  Mic: (p: P) => <svg {...base(p.size)} className={p.className}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>,
  Globe: (p: P) => <svg {...base(p.size)} className={p.className}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>,
  Brain: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3ZM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-3 3h0a3 3 0 0 1-3-3" /></svg>,
  Image: (p: P) => <svg {...base(p.size)} className={p.className}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" /></svg>,
  Copy: (p: P) => <svg {...base(p.size)} className={p.className}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>,
  Check: (p: P) => <svg {...base(p.size)} className={p.className}><path d="m5 12 5 5 9-10" /></svg>,
  Speaker: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M4 9v6h4l5 4V5L8 9H4ZM17 8a5 5 0 0 1 0 8M19.5 5.5a9 9 0 0 1 0 13" /></svg>,
  Refresh: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" /></svg>,
  Flag: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></svg>,
  Download: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>,
  Dots: (p: P) => <svg {...base(p.size)} className={p.className}><circle cx="5" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="19" cy="12" r="1.3" /></svg>,
  Menu: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M4 6h16M4 12h16M4 18h16" /></svg>,
  X: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M6 6l12 12M18 6 6 18" /></svg>,
  Search: (p: P) => <svg {...base(p.size)} className={p.className}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>,
  Settings: (p: P) => <svg {...base(p.size)} className={p.className}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></svg>,
  Shield: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" /></svg>,
  Logout: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" /></svg>,
  Archive: (p: P) => <svg {...base(p.size)} className={p.className}><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v11h14V8M10 12h4" /></svg>,
  Trash: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>,
  Pencil: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M4 20h4L19 9l-4-4L4 16v4Z" /></svg>,
  Pin: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M9 4h6l-1 6 4 4H6l4-4-1-6ZM12 14v7" /></svg>,
  File: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M14 3H6v18h12V7l-4-4Z" /><path d="M14 3v4h4" /></svg>,
  Sparkle: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z" /></svg>,
  Ghost: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M6 20V10a6 6 0 0 1 12 0v10l-2-1.5L14 20l-2-1.5L10 20l-2-1.5L6 20Z" /><circle cx="10" cy="10" r=".8" /><circle cx="14" cy="10" r=".8" /></svg>,
  Chevron: (p: P) => <svg {...base(p.size)} className={p.className}><path d="m6 9 6 6 6-6" /></svg>,
  Sun: (p: P) => <svg {...base(p.size)} className={p.className}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>,
  ThumbUp: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M7 10v10H4V10h3Zm0 0 4-7a2.5 2.5 0 0 1 2.5 2.5V9h5a2 2 0 0 1 2 2.3l-1.3 7A2 2 0 0 1 17.2 20H7" /></svg>,
  ThumbDown: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M17 14V4h3v10h-3Zm0 0-4 7a2.5 2.5 0 0 1-2.5-2.5V15h-5a2 2 0 0 1-2-2.3l1.3-7A2 2 0 0 1 6.8 4H17" /></svg>,
  Share: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></svg>,
  Wave: (p: P) => <svg {...base(p.size)} strokeWidth={2.2} className={p.className}><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4" /></svg>,
  MicOff: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M15 10V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 5 2.2M5 11a7 7 0 0 0 11.3 5.5M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18" /></svg>,
  Hand: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-.5a6 6 0 0 1-4.6-2.2L3.5 15.5a1.5 1.5 0 0 1 2.3-1.9L8 16" /></svg>,
  Lock: (p: P) => <svg {...base(p.size)} className={p.className}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>,
  Heart: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" /></svg>,
  Drive: (p: P) => <svg {...base(p.size)} className={p.className}><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></svg>,
  Sliders: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>,
  Info: (p: P) => <svg {...base(p.size)} strokeWidth={2} className={p.className}><path d="M12 11v6M12 7.5v.01" /></svg>,
  User: (p: P) => <svg {...base(p.size)} className={p.className}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>,
  Feedback: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12Z" /><path d="M12 8v4.5" /><path d="M12 15.5h.01" /></svg>,
  Moon: (p: P) => <svg {...base(p.size)} className={p.className}><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" /></svg>,
};

/** Four-point sparkle used by the VEXORA mark and the assistant emblem (24×24 box). */
export const SPARKLE_MAIN = "M12 2.5c.55 5.05 4.45 8.95 9.5 9.5-5.05.55-8.95 4.45-9.5 9.5-.55-5.05-4.45-8.95-9.5-9.5 5.05-.55 8.95-4.45 9.5-9.5Z";
export const SPARKLE_SMALL = "M19.25 1.75c.18 1.45.85 2.12 2.25 2.25-1.4.18-2.07.85-2.25 2.25-.18-1.4-.85-2.07-2.25-2.25 1.4-.13 2.07-.8 2.25-2.25Z";

/**
 * App mark: a gradient tile with a white sparkle. Pure CSS gradient + path (no SVG <defs>), so
 * repeated or hidden copies always render, and it works in server components.
 */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="brand-gradient inline-flex shrink-0 items-center justify-center shadow-sm" style={{ width: size, height: size, borderRadius: size * 0.28 }} aria-hidden>
      <svg width={size * 0.66} height={size * 0.66} viewBox="0 0 24 24" aria-hidden>
        <path d={SPARKLE_MAIN} fill="#fff" />
        <path d={SPARKLE_SMALL} fill="#fff" opacity=".85" />
      </svg>
    </span>
  );
}
