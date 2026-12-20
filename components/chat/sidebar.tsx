"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { Menu } from "../ui";
import { Avatar } from "../avatar";
import type { SettingsPage } from "../settings/settings-sheet";
import type { ConversationSummary, PublicUser } from "@/lib/types";
import type { DictKey } from "@/lib/i18n/locales/en";

type Props = {
  user: PublicUser;
  conversations: ConversationSummary[];
  activeId: string | null;
  archivedView: boolean;
  search: string;
  loading: boolean;
  onSearch: (q: string) => void;
  onToggleArchived: () => void;
  onNew: () => void;
  onOpen: (id: string) => void;
  onRename: (c: ConversationSummary) => void;
  onPin: (c: ConversationSummary) => void;
  onArchive: (c: ConversationSummary) => void;
  onDelete: (c: ConversationSummary) => void;
  /** Start a new chat in image mode; absent when no image model is enabled. */
  onImages?: () => void;
  onClose: () => void;
  onCollapse: () => void;
  onOpenSettings: (page?: SettingsPage) => void;
  /** Open the Feedback / Report issue sheet. */
  onFeedback: () => void;
};

function bucket(d: Date, now: Date): DictKey {
  const day = 86_400_000;
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = d.getTime();
  if (t >= startToday) return "chat.today";
  if (t >= startToday - day) return "chat.yesterday";
  if (t >= startToday - 7 * day) return "chat.previous7";
  return "chat.older";
}

/**
 * The chat drawer, laid out like the mobile apps: brand + round search button on top, a few
 * shortcuts, the history, and a fixed footer with the blue "Chat" button and the account
 * button (initials) that opens Settings.
 */
export function Sidebar(p: Props) {
  const { t } = useI18n();
  const [searching, setSearching] = useState(Boolean(p.search));
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searching) searchRef.current?.focus();
  }, [searching]);

  const groups = useMemo(() => {
    const now = new Date();
    const out: { key: DictKey; items: ConversationSummary[] }[] = [];
    const pinned = p.conversations.filter((c) => c.pinned);
    if (pinned.length) out.push({ key: "nav.pinned", items: pinned });
    for (const c of p.conversations.filter((c) => !c.pinned)) {
      const key = bucket(new Date(c.updated_at), now);
      const g = out.find((x) => x.key === key);
      if (g) g.items.push(c);
      else out.push({ key, items: [c] });
    }
    return out;
  }, [p.conversations]);

  const closeSearch = () => {
    setSearching(false);
    p.onSearch("");
  };
  const name = p.user.isGuest ? t("guest.name") : p.user.displayName || p.user.email;
  const nav = "flex min-h-11 w-full items-center gap-3.5 rounded-xl px-3 text-start text-[0.97rem] font-medium text-fg transition active:bg-hover hover:bg-hover/70";

  return (
    <aside
      className="flex h-dvh w-[min(85vw,20rem)] flex-col border-e border-line bg-elev md:w-[17.5rem] md:bg-soft/60 md:backdrop-blur"
      aria-label={t("nav.chats")}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        if (searching) closeSearch();
        else p.onClose();
      }}
    >
      {/* Top: brand at the start, round search button at the end (below the status bar / notch). */}
      <div className="shrink-0 px-3 pb-2 pt-[max(0.625rem,env(safe-area-inset-top))]">
        {searching ? (
          <div className="flex h-11 items-center gap-2 rounded-full bg-soft px-3 ring-1 ring-line/70">
            <Icon.Search size={18} className="shrink-0 text-muted" />
            <input
              ref={searchRef}
              type="search"
              className="min-w-0 flex-1 bg-transparent text-[0.97rem] text-fg outline-none placeholder:text-muted"
              placeholder={t("nav.searchChats")}
              aria-label={t("nav.searchChats")}
              value={p.search}
              onChange={(e) => p.onSearch(e.target.value)}
            />
            <button type="button" className="icon-btn !h-8 !w-8 shrink-0 !rounded-full" onClick={closeSearch} aria-label={t("common.close")}>
              <Icon.X size={16} />
            </button>
          </div>
        ) : (
          <div className="flex h-11 items-center justify-between gap-2">
            <Link href="/chat" className="truncate rounded-lg px-1 text-lg font-semibold tracking-tight" onClick={(e) => { e.preventDefault(); p.onNew(); }}>
              {t("app.name")}
            </Link>
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" className="sheet-round" onClick={() => setSearching(true)} aria-label={t("nav.searchChats")} title={t("nav.searchChats")} data-testid="sidebar-search">
                <Icon.Search size={20} />
              </button>
              <button type="button" className="sheet-round max-md:hidden" onClick={p.onCollapse} aria-label={t("nav.toggleSidebar")} title={t("nav.toggleSidebar")}>
                <Icon.SidebarToggle size={20} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Shortcuts: only sections that exist in VEXORA. */}
      {!searching && (
        <div className="shrink-0 space-y-0.5 px-2">
          {p.onImages && (
            <button type="button" className={nav} onClick={p.onImages}>
              <Icon.Image size={20} className="shrink-0 text-fg/75" /> {t("nav.images")}
            </button>
          )}
          <button type="button" className={nav} onClick={() => p.onOpenSettings("personalization")}>
            <Icon.Sliders size={20} className="shrink-0 text-fg/75" /> {t("nav.customize")}
          </button>
          <button type="button" className={nav} onClick={p.onFeedback} data-testid="sidebar-feedback">
            <Icon.Feedback size={20} className="shrink-0 text-fg/75" /> {t("feedback.open")}
          </button>
          <button type="button" className={`${nav} ${p.archivedView ? "bg-hover" : ""}`} onClick={p.onToggleArchived} aria-pressed={p.archivedView}>
            <Icon.Archive size={20} className="shrink-0 text-fg/75" /> {p.archivedView ? t("common.back") : t("nav.archived")}
          </button>
          {p.user.role !== "user" && (
            <a className={nav} href={p.user.role === "admin" ? "/admin" : "/admin/reports"}>
              <Icon.Shield size={20} className="shrink-0 text-fg/75" /> {t("nav.admin")}
            </a>
          )}
        </div>
      )}

      <div className="mx-4 mt-2 h-px shrink-0 bg-line/80" role="separator" />

      <nav className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label={t("nav.chats")}>
        {!p.loading && p.conversations.length === 0 && (
          <p className="px-3 py-6 text-center text-sm text-muted">{p.search ? t("nav.noResults") : t("nav.noChats")}</p>
        )}
        {groups.map((g) => (
          <section key={g.key} className="mt-4 first:mt-3">
            <h3 className="px-3 pb-1 text-xs font-medium text-subtle">{t(g.key)}</h3>
            <ul className="space-y-0.5">
              {g.items.map((c) => (
                <li key={c.id} className={`group relative flex h-11 items-center rounded-xl ${c.id === p.activeId ? "bg-hover" : "hover:bg-hover/60"}`}>
                  <button
                    type="button"
                    className="h-full min-w-0 flex-1 truncate px-3 text-start text-[0.95rem]"
                    onClick={() => p.onOpen(c.id)}
                    aria-current={c.id === p.activeId ? "page" : undefined}
                    dir="auto"
                    title={c.title}
                  >
                    {c.title || t("chat.untitled")}
                  </button>
                  <div className={`shrink-0 pe-1 ${c.id === p.activeId ? "" : "md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"}`}>
                    <Menu
                      label={t("common.actions")}
                      triggerClassName="!h-9 !w-9 !rounded-full text-subtle"
                      trigger={<Icon.Dots size={16} />}
                      items={[
                        { label: t("common.rename"), icon: <Icon.Pencil size={15} />, onSelect: () => p.onRename(c) },
                        { label: c.pinned ? t("nav.unpin") : t("nav.pin"), icon: <Icon.Pin size={15} />, onSelect: () => p.onPin(c) },
                        { label: c.archived ? t("common.unarchive") : t("common.archive"), icon: <Icon.Archive size={15} />, onSelect: () => p.onArchive(c) },
                        "separator",
                        { label: t("common.delete"), icon: <Icon.Trash size={15} />, danger: true, onSelect: () => p.onDelete(c) },
                      ]}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>

      {/* Footer, fixed at the bottom above the home indicator: blue "Chat" pill + account button. */}
      <div className="flex shrink-0 items-center justify-between gap-3 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
        <button type="button" className="pill-blue" onClick={p.onNew} data-testid="sidebar-new-chat">
          <Icon.NewChat size={18} /> {t("nav.chat")}
        </button>
        <button
          type="button"
          className="shrink-0 rounded-full ring-1 ring-line/70 transition active:scale-95"
          style={{ touchAction: "manipulation" }}
          onClick={() => p.onOpenSettings()}
          aria-label={`${t("nav.settings")} · ${name}`}
          title={name}
          data-testid="account-button"
        >
          <Avatar user={p.user} size={44} initials={2} />
        </button>
      </div>
    </aside>
  );
}
