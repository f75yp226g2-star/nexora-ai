"use client";

import { useEffect } from "react";
import { Markdown } from "@/components/chat/markdown";
import { useI18n } from "@/components/i18n-provider";
import { Logo } from "@/components/icons";

type Msg = { id: string; role: "user" | "assistant"; content: string; model: string | null; sources: { title: string; url: string }[] };

export function PrintView({ title, messages }: { title: string; messages: Msg[] }) {
  const { t } = useI18n();
  useEffect(() => {
    document.documentElement.dataset.theme = "light";
    const h = setTimeout(() => window.print(), 600);
    return () => clearTimeout(h);
  }, []);
  return (
    <div className="mx-auto max-w-3xl bg-white p-8 text-black">
      <div className="no-print mb-6 flex justify-end">
        <button className="btn btn-primary" onClick={() => window.print()}>{t("chat.print")}</button>
      </div>
      <div className="mb-6 flex items-center gap-3 border-b pb-4">
        <Logo size={32} />
        <div>
          <h1 className="text-xl font-semibold" dir="auto">{title || t("chat.untitled")}</h1>
          <p className="text-xs text-gray-500">{t("app.name")} — <bdi>{t("app.tagline")}</bdi></p>
        </div>
      </div>
      {messages.map((m) => (
        <section key={m.id} className="mb-6 break-inside-avoid-page">
          <h2 className="mb-1 text-sm font-semibold text-gray-600">
            {m.role === "user" ? t("chat.you") : `${t("chat.assistant")}${m.model ? ` · ${m.model}` : ""}`}
          </h2>
          {m.role === "user" ? <p className="whitespace-pre-wrap" dir="auto">{m.content}</p> : <Markdown text={m.content} />}
          {m.sources.length > 0 && (
            <ol className="mt-2 list-decimal ps-5 text-xs text-gray-600">
              {m.sources.map((s) => <li key={s.url}>{s.title} — <span dir="ltr">{s.url}</span></li>)}
            </ol>
          )}
        </section>
      ))}
    </div>
  );
}
