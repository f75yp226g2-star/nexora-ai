"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useI18n } from "../i18n-provider";
import { Icon, Logo } from "../icons";
import { Menu } from "../ui";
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

  const name = p.user.isGuest ? t("guest.name") : p.user.displayName || p.user.email;
  const row = "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start text-sm hover:bg-hover";

  return (
    <aside className="flex h-full w-[17.5rem] max-w-[85vw] flex-col border-e border-line bg-soft/60 backdrop-blur max-md:bg-elev" aria-label={t("nav.chats")}>
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 px-3">
        <Link href="/chat" className="flex items-center gap-2 rounded-lg px-1 font-semibold" onClick={(e) => { e.preventDefault(); p.onNew(); }}>
          <Logo size={24} /> <span>{t("app.name")}</span>
        </Link>
        <button className="icon-btn md:hidden" onClick={p.onClose} aria-label={t("common.close")}><Icon.X /></button>
        <button className="icon-btn max-md:hidden" onClick={p.onCollapse} aria-label={t("nav.toggleSidebar")} title={t("nav.toggleSidebar")}><Icon.SidebarToggle /></button>
      </div>

      <div className="space-y-0.5 px-2">
        <button className={`${row} font-medium`} onClick={p.onNew}>
          <Icon.NewChat size={18} /> {t("nav.newChat")}
        </button>
        <label className="flex items-center gap-3 rounded-lg px-2.5 py-1.5 text-sm text-muted focus-within:bg-hover hover:bg-hover">
          <Icon.Search size={18} className="shrink-0" />
          <input
            type="search"
            className="min-w-0 flex-1 bg-transparent py-0.5 text-fg outline-none placeholder:text-muted"
            placeholder={t("nav.searchChats")}
            aria-label={t("nav.searchChats")}
            value={p.search}
            onChange={(e) => p.onSearch(e.target.value)}
          />
        </label>
        <button className={`${row} ${p.archivedView ? "bg-hover" : ""}`} onClick={p.onToggleArchived} aria-pressed={p.archivedView}>
          <Icon.Archive size={18} /> {p.archivedView ? t("common.back") : t("nav.archived")}
        </button>
      </div>

      <nav className="scrollbar-thin mt-2 flex-1 overflow-y-auto px-2 pb-3">
        {!p.loading && p.conversations.length === 0 && (
          <p className="px-2.5 py-6 text-center text-sm text-muted">{p.search ? t("nav.noResults") : t("nav.noChats")}</p>
        )}
        {groups.map((g) => (
          <section key={g.key} className="mt-4 first:mt-2">
            <h3 className="px-2.5 pb-1 text-xs font-medium text-subtle">{t(g.key)}</h3>
            <ul>
              {g.items.map((c) => (
                <li key={c.id} className={`group relative flex h-9 items-center rounded-lg ${c.id === p.activeId ? "bg-hover" : "hover:bg-hover/70"}`}>
                  <button
                    className="h-full min-w-0 flex-1 truncate px-2.5 text-start text-sm"
                    onClick={() => p.onOpen(c.id)}
                    aria-current={c.id === p.activeId ? "page" : undefined}
                    dir="auto"
                    title={c.title}
                  >
                    {c.title || t("chat.untitled")}
                  </button>
                  <div className={`shrink-0 ${c.id === p.activeId ? "" : "md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"}`}>
                    <Menu
                      label={t("common.actions")}
                      triggerClassName="!h-8 !w-8 text-subtle"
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

      <div className="shrink-0 border-t border-line px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2">
        {p.user.isGuest && (
          <p className="px-2.5 pb-2 text-[0.7rem] leading-relaxed text-subtle" data-testid="guest-note">{t("guest.notice")}</p>
        )}
        <div className="flex items-center gap-1">
          <Menu
            label={t("common.menu")}
            up
            align="start"
            className="min-w-0 flex-1"
            triggerClassName="!h-auto !w-full !justify-start gap-2.5 !rounded-lg px-2 py-1.5 text-start"
            trigger={
              <>
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${p.user.isGuest ? "bg-soft text-muted" : "bg-accent text-white"}`} aria-hidden>
                  {p.user.isGuest ? <Icon.Ghost size={16} /> : (name || "?").trim().charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-fg" dir="auto">{name}</span>
                  <span className="block truncate text-xs text-muted" dir={p.user.isGuest ? undefined : "ltr"}>{p.user.isGuest ? t("guest.temporary") : p.user.email}</span>
                </span>
              </>
            }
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
          <button className="icon-btn shrink-0" onClick={p.onOpenSettings} aria-label={t("nav.settings")} title={t("nav.settings")}>
            <Icon.Settings />
          </button>
        </div>
      </div>
    </aside>
  );
}
