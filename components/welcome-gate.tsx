"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "./i18n-provider";
import { SPARKLE_MAIN, SPARKLE_SMALL } from "./icons";
import { LanguageSelect, Spinner } from "./ui";
import { EditionSegments } from "./edition-picker";
import { api } from "@/lib/client/api";
import { DEFAULT_EDITION, EDITION_STORAGE_KEY, isEdition, type EditionId, type PublicEdition } from "@/lib/editions";

type Props = {
  editions: PublicEdition[];
  guestEnabled: boolean;
  registrationOpen: boolean;
  /** Set when already signed in (the gate was opened with ?welcome): offers "Continue". */
  signedInName: string | null;
};

/**
 * Pre-chat welcome screen: brand, tagline, edition selector and the three ways in.
 * Every action is real: Sign in / Create account go to the auth pages, "Continue as
 * guest" creates a server-side guest session. The chosen edition is kept in
 * localStorage and the URL, and the chat sends it with each request.
 */
export function WelcomeGate({ editions, guestEnabled, registrationOpen, signedInName }: Props) {
  const { t, te, locale } = useI18n();
  const [edition, setEdition] = useState<EditionId>(DEFAULT_EDITION);
  const [busy, setBusy] = useState<null | "guest">(null);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const fromUrl = new URLSearchParams(location.search).get("edition");
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(EDITION_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    if (isEdition(fromUrl)) setEdition(fromUrl);
    else if (isEdition(stored)) setEdition(stored);
  }, []);

  const choose = (id: EditionId) => {
    setEdition(id);
    try {
      localStorage.setItem(EDITION_STORAGE_KEY, id);
    } catch {
      /* the URL still carries it */
    }
  };

  /** Fade out, then navigate (full load so the server renders the signed-in state). */
  const go = (href: string) => {
    choose(edition);
    setLeaving(true);
    setTimeout(() => window.location.assign(href), 180);
  };

  const guest = async () => {
    if (busy) return;
    setBusy("guest");
    setError(null);
    try {
      await api("/api/auth/guest", { json: { locale } });
      go(`/chat?edition=${encodeURIComponent(edition)}`);
    } catch (e) {
      setError(te(e));
      setBusy(null);
    }
  };

  return (
    <div className={`welcome-gate relative flex min-h-dvh flex-col overflow-hidden text-white transition-opacity duration-200 ${leaving ? "opacity-0" : "opacity-100"}`}>
      <div className="welcome-glow" aria-hidden />
      <header className="relative z-10 flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <span className="text-sm font-semibold tracking-[0.2em] text-white/80">VEXORA AI</span>
        <LanguageSelect signedIn={Boolean(signedInName)} className="welcome-select !w-auto max-w-[11rem]" />
      </header>

      <main id="main" className="relative z-10 flex flex-1 items-center justify-center px-4 pb-10 pt-4 sm:px-6">
        <div className="welcome-card w-full max-w-md rounded-[2rem] px-5 py-8 text-center sm:px-9 sm:py-10">
          <div className="welcome-emblem mx-auto flex h-20 w-20 items-center justify-center rounded-full" aria-hidden>
            <svg width="44" height="44" viewBox="0 0 24 24">
              <defs>
                <linearGradient id="wg" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#f5d58a" />
                  <stop offset="1" stopColor="#c9a2ff" />
                </linearGradient>
              </defs>
              <path d={SPARKLE_MAIN} fill="url(#wg)" />
              <path d={SPARKLE_SMALL} fill="#f5d58a" opacity=".9" />
            </svg>
          </div>
          <h1 className="mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">{t("app.name")}</h1>
          <p className="welcome-tagline mt-2 text-base font-medium sm:text-lg"><bdi>{t("app.tagline")}</bdi></p>
          <p className="mx-auto mt-3 max-w-xs text-sm text-white/60">{t("welcome.subtitle")}</p>

          <div className="mt-7">
            <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-white/45">{t("edition.label")}</div>
            <EditionSegments editions={editions} value={edition} onChange={choose} />
          </div>

          {error && <p className="mt-5 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-200" role="alert">{error}</p>}

          <div className="mt-7 grid gap-2.5">
            {signedInName ? (
              <button type="button" className="welcome-primary" onClick={() => go(`/chat?edition=${encodeURIComponent(edition)}`)}>
                {t("welcome.continueAs", { name: signedInName })}
              </button>
            ) : (
              <>
                <Link href="/login" className="welcome-primary" onClick={(e) => { e.preventDefault(); go("/login"); }}>
                  {t("nav.signIn")}
                </Link>
                {registrationOpen && (
                  <Link href="/register" className="welcome-secondary" onClick={(e) => { e.preventDefault(); go("/register"); }}>
                    {t("welcome.createAccount")}
                  </Link>
                )}
                {guestEnabled && (
                  <button type="button" className="welcome-ghost" onClick={guest} disabled={busy !== null} aria-busy={busy === "guest"}>
                    {busy === "guest" ? <Spinner /> : null}
                    {t("welcome.guest")}
                  </button>
                )}
              </>
            )}
          </div>
          {!signedInName && guestEnabled && <p className="mt-3 text-xs text-white/45">{t("welcome.guestHelp")}</p>}
        </div>
      </main>

      <footer className="relative z-10 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-xs text-white/45">
        <Link href="/privacy" className="hover:text-white/80">{t("nav.privacy")}</Link>
        <span className="mx-3">·</span>
        <Link href="/terms" className="hover:text-white/80">{t("nav.terms")}</Link>
      </footer>
    </div>
  );
}
