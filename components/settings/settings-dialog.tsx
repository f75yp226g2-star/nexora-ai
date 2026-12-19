"use client";

import { useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { Dialog } from "../ui";
import { AccountPanel, AppearancePanel, ChatPanel } from "./panels";
import type { Bootstrap } from "@/lib/types";

type Tab = "appearance" | "chat" | "account";

/** Quick settings window opened from the chat menu. Memory, security and data stay on /settings. */
export function SettingsDialog({ boot, open, onClose }: { boot: Bootstrap; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("appearance");
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "appearance", label: t("settings.appearance"), icon: <Icon.Sun size={16} /> },
    { id: "chat", label: t("settings.chat"), icon: <Icon.Sparkle size={16} /> },
    { id: "account", label: t("settings.accountLanguage"), icon: <Icon.Globe size={16} /> },
  ];
  return (
    <Dialog open={open} onClose={onClose} title={t("settings.title")} wide>
      <div className="flex flex-col gap-4 sm:flex-row">
        <nav className="sm:w-48 sm:shrink-0" aria-label={t("settings.title")}>
          <ul className="flex gap-1 overflow-x-auto sm:flex-col" role="tablist">
            {tabs.map((x) => (
              <li key={x.id}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === x.id}
                  onClick={() => setTab(x.id)}
                  className={`flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-start text-sm ${tab === x.id ? "bg-hover font-medium" : "text-muted hover:bg-soft"}`}
                >
                  {x.icon}
                  {x.label}
                </button>
              </li>
            ))}
          </ul>
          <a href="/settings" className="mt-2 hidden items-center gap-1 rounded-lg px-3 py-2 text-sm text-accent hover:bg-soft sm:flex">
            {t("settings.allSettings")}
          </a>
        </nav>
        <div className="min-w-0 flex-1" role="tabpanel">
          {tab === "appearance" && <AppearancePanel boot={boot} />}
          {tab === "chat" && <ChatPanel boot={boot} />}
          {tab === "account" && <AccountPanel boot={boot} />}
          <a href="/settings" className="mt-4 block text-sm text-accent sm:hidden">{t("settings.allSettings")}</a>
        </div>
      </div>
    </Dialog>
  );
}
