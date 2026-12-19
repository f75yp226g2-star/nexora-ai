"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useI18n } from "../i18n-provider";
import { Icon, Logo } from "../icons";
import { LanguageSelect, Menu, ThemeToggle } from "../ui";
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
  onSignOut: () => void;
  /** End this session and go to `to` (sign-in or registration). Guests' data is deleted. */
  onLeave: (to: "/login" | "/register") => void;
  onClose: () => void;
  onCollapse: () => void;
  onOpenSettings: () => void;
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

export function Sidebar(p: Props) {
  const { t } = useI18n();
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

  return (
    <aside className="flex h-full w-72 flex-col border-e border-line bg-soft/60 backdrop-blur max-md:bg-elev" aria-label={t("nav.chats")}>
      <div className="flex items-center justify-between gap-2 p-3">
        <Link href="/chat" className="flex items-center gap-2 font-semibold" onClick={(e) => { e.preventDefault(); p.onNew(); }}>
          <Logo size={26} /> <span>{t("app.name")}</span>
        </Link>
        <button className="icon-btn md:hidden" onClick={p.onClose} aria-label={t("common.close")}><Icon.X /></button>
        <button className="icon-btn max-md:hidden" onClick={p.onCollapse} aria-label={t("nav.toggleSidebar")} title={t("nav.toggleSidebar")}><Icon.SidebarToggle /></button>
      </div>
      <div className="space-y-2 px-3">
        <button className="btn w-full justify-start !rounded-full !border-line !bg-elev hover:!bg-hover" onClick={p.onNew}>
          <Icon.NewChat /> {t("nav.newChat")}
        </button>
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 start-2.5 flex items-center text-subtle"><Icon.Search size={16} /></span>
          <input
            type="search"
            className="input !ps-8 text-sm"
            placeholder={t("nav.searchChats")}
            aria-label={t("nav.searchChats")}
            value={p.search}
            onChange={(e) => p.onSearch(e.target.value)}
          />
        </div>
      </div>
      <nav className="scrollbar-thin mt-3 flex-1 overflow-y-auto px-2 pb-2">
        <button className="mb-1 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs font-medium text-muted hover:bg-hover" onClick={p.onToggleArchived} aria-pressed={p.archivedView}>
          <Icon.Archive size={14} /> {p.archivedView ? t("common.back") : t("nav.archived")}
        </button>
        {!p.loading && p.conversations.length === 0 && (
          <p className="px-2 py-6 text-center text-sm text-muted">{p.search ? t("nav.noResults") : t("nav.noChats")}</p>
        )}
        {groups.map((g) => (
          <div key={g.key} className="mt-3">
            <h3 className="px-2 pb-1 text-xs font-medium text-subtle">{t(g.key)}</h3>
            <ul>
              {g.items.map((c) => (
                <li key={c.id} className={`group flex items-center rounded-lg ${c.id === p.activeId ? "bg-hover" : "hover:bg-soft"}`}>
                  <button
                    className="min-w-0 flex-1 truncate px-2 py-2 text-start text-sm"
                    onClick={() => p.onOpen(c.id)}
                    aria-current={c.id === p.activeId ? "page" : undefined}
                    dir="auto"
                    title={c.title}
                  >
                    {c.title || t("chat.untitled")}
                  </button>
                  <div className="opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                    <Menu
                      label={t("common.actions")}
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
          </div>
        ))}
      </nav>
      <div className="border-t border-line p-3">
        <div className="mb-2 flex items-center gap-2">
          <LanguageSelect signedIn className="flex-1 !w-full" />
          <ThemeToggle signedIn />
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            {p.user.isGuest ? (
              <>
                <div className="truncate text-sm font-medium">{t("guest.name")}</div>
                <div className="truncate text-xs text-muted">{t("guest.temporary")}</div>
              </>
            ) : (
              <>
                <div className="truncate text-sm font-medium" dir="auto">{p.user.displayName || p.user.email}</div>
                <div className="truncate text-xs text-muted" dir="ltr">{p.user.email}</div>
              </>
            )}
          </div>
          <Menu
            label={t("common.menu")}
            up
            trigger={<Icon.Settings />}
            items={[
              { label: t("nav.settings"), icon: <Icon.Settings size={15} />, onSelect: p.onOpenSettings },
              { label: t("settings.allSettings"), icon: <Icon.Shield size={15} />, onSelect: () => (window.location.href = "/settings") },
              ...(p.user.role !== "user" ? [{ label: t("nav.admin"), icon: <Icon.Shield size={15} />, onSelect: () => (window.location.href = p.user.role === "admin" ? "/admin" : "/admin/reports") }] : []),
              { label: t("nav.privacy"), onSelect: () => window.open("/privacy", "_blank") },
              { label: t("nav.terms"), onSelect: () => window.open("/terms", "_blank") },
              "separator",
              ...(p.user.isGuest
                ? [
                    { label: t("guest.createAccount"), icon: <Icon.Sparkle size={15} />, onSelect: () => p.onLeave("/register") },
                    { label: t("guest.signIn"), icon: <Icon.Logout size={15} />, onSelect: () => p.onLeave("/login") },
                    { label: t("guest.exit"), icon: <Icon.Trash size={15} />, danger: true, onSelect: p.onSignOut },
                  ]
                : [
                    { label: t("nav.switchAccount"), icon: <Icon.Logout size={15} />, onSelect: () => p.onLeave("/login") },
                    { label: t("nav.signOut"), icon: <Icon.Logout size={15} />, onSelect: p.onSignOut },
                  ]),
            ]}
          />
        </div>
      </div>
    </aside>
  );
}
