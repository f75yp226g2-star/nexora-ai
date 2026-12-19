"use client";

import Link from "next/link";
import { Logo } from "./icons";
import { useI18n } from "./i18n-provider";
import { LanguageSelect, ThemeToggle } from "./ui";

export function AuthShell({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-full flex-col">
      <header className="flex items-center justify-between p-4">
        <Link href="/" className="flex items-center gap-2 font-semibold"><Logo /> {t("app.name")}</Link>
        <div className="flex items-center gap-2"><LanguageSelect signedIn={false} /><ThemeToggle signedIn={false} /></div>
      </header>
      <main id="main" className="flex flex-1 items-center justify-center p-4">
        <div className="card w-full max-w-sm p-6 shadow-xl">
          <h1 className="mb-1 text-2xl font-semibold">{title}</h1>
          <p className="mb-6 text-sm text-muted"><bdi>{t("app.tagline")}</bdi></p>
          {children}
          {footer && <div className="mt-6 text-center text-sm text-muted">{footer}</div>}
        </div>
      </main>
      <footer className="p-4 text-center text-xs text-muted">
        <Link href="/privacy" className="hover:text-fg">{t("nav.privacy")}</Link>
        <span className="mx-2">·</span>
        <Link href="/terms" className="hover:text-fg">{t("nav.terms")}</Link>
      </footer>
    </div>
  );
}
