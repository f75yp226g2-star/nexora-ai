import Link from "next/link";
import { cookies } from "next/headers";
import { getDictionary, type DictKey } from "@/lib/i18n";
import { LOCALE_COOKIE, LOCALE_BCP47, isLocale } from "@/lib/i18n/config";
import { currentSession } from "@/lib/server/auth";
import { Logo } from "./icons";

const UPDATED = "2026-12-19";

export async function LegalPage({ doc, sections }: { doc: "privacy" | "terms"; sections: number }) {
  const s = await currentSession().catch(() => null);
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = s?.user.locale ?? cookieLocale;
  const d = getDictionary(locale);
  const date = new Intl.DateTimeFormat(LOCALE_BCP47[isLocale(locale) ? locale : "en"], { dateStyle: "long" }).format(new Date(UPDATED));
  return (
    <div className="mx-auto max-w-3xl px-5 py-10">
      <Link href="/" className="mb-8 flex items-center gap-2 font-semibold"><Logo /> {d["app.name"]}</Link>
      <h1 className="text-3xl font-bold">{d[`${doc}.title` as DictKey]}</h1>
      <p className="mt-2 text-sm text-muted">{d["legal.updated"].replace("{date}", date)}</p>
      <p className="mt-4 rounded-xl border border-line bg-soft p-3 text-sm text-muted">{d["legal.notice"]}</p>
      {Array.from({ length: sections }, (_, i) => i + 1).map((n) => (
        <section key={n} className="mt-8">
          <h2 className="text-xl font-semibold">{d[`${doc}.s${n}t` as DictKey]}</h2>
          <p className="mt-2 leading-7 text-muted">{d[`${doc}.s${n}` as DictKey]}</p>
        </section>
      ))}
    </div>
  );
}
