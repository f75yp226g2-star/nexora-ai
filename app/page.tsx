import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentSession } from "@/lib/server/auth";
import { getDictionary } from "@/lib/i18n";
import { LOCALE_COOKIE } from "@/lib/i18n/config";
import { Icon, Logo } from "@/components/icons";
import { LanguageSelect, ThemeToggle } from "@/components/ui";

export default async function Home() {
  const s = await currentSession();
  if (s) redirect(s.mfaPending ? "/mfa" : "/chat");
  const d = getDictionary((await cookies()).get(LOCALE_COOKIE)?.value);
  const features = [
    { icon: <Icon.Sparkle />, title: d["landing.f1Title"], body: d["landing.f1Body"] },
    { icon: <Icon.Globe />, title: d["landing.f2Title"], body: d["landing.f2Body"] },
    { icon: <Icon.File />, title: d["landing.f3Title"], body: d["landing.f3Body"] },
    { icon: <Icon.Shield />, title: d["landing.f4Title"], body: d["landing.f4Body"] },
    { icon: <Icon.Brain />, title: d["landing.f5Title"], body: d["landing.f5Body"] },
    { icon: <Icon.Mic />, title: d["landing.f6Title"], body: d["landing.f6Body"] },
  ];
  return (
    <div className="min-h-full">
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="flex items-center gap-2 font-semibold">
          <Logo /> <span>{d["app.name"]}</span>
        </div>
        <nav className="flex flex-wrap items-center justify-end gap-2">
          <LanguageSelect signedIn={false} />
          <ThemeToggle signedIn={false} />
          <Link className="btn btn-ghost" href="/login">{d["nav.signIn"]}</Link>
          <Link className="btn btn-primary hidden sm:inline-flex" href="/register">{d["nav.signUp"]}</Link>
        </nav>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-5">
        <section className="py-16 text-center sm:py-24">
          <div className="mx-auto mb-6 w-fit"><Logo size={72} /></div>
          <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
            <span className="brand-text">{d["app.tagline"]}</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-muted">{d["landing.subtitle"]}</p>
          <div className="mt-8 flex justify-center gap-3">
            <Link className="btn btn-primary !px-6 !py-3 text-base" href="/register">{d["landing.getStarted"]}</Link>
            <Link className="btn !px-6 !py-3 text-base" href="/login">{d["nav.signIn"]}</Link>
          </div>
        </section>
        <section className="grid gap-4 pb-20 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div key={f.title} className="card p-5">
              <div className="mb-3 inline-flex rounded-xl bg-soft p-2.5 text-accent">{f.icon}</div>
              <h2 className="font-semibold">{f.title}</h2>
              <p className="mt-1 text-sm text-muted">{f.body}</p>
            </div>
          ))}
        </section>
      </main>
      <footer className="border-t border-line py-6 text-center text-sm text-muted">
        <Link href="/privacy" className="hover:text-fg">{d["nav.privacy"]}</Link>
        <span className="mx-3">·</span>
        <Link href="/terms" className="hover:text-fg">{d["nav.terms"]}</Link>
      </footer>
    </div>
  );
}
