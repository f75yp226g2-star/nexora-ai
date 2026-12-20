import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import "./globals.css";
import { I18nProvider } from "@/components/i18n-provider";
import { ErrorReporter } from "@/components/error-reporter";
import { getDictionary } from "@/lib/i18n";
import { DEFAULT_LOCALE, dirOf, isLocale, LOCALE_COOKIE, type Locale } from "@/lib/i18n/config";
import { currentSession } from "@/lib/server/auth";

export const metadata: Metadata = {
  title: "VEXORA AI",
  description: "Think Beyond. Create Without Limits.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "VEXORA AI", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0a0c11" },
    { media: "(prefers-color-scheme: light)", color: "#f7f7fb" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const session = await currentSession().catch(() => null);
  const cookieLocale = jar.get(LOCALE_COOKIE)?.value;
  const locale: Locale = session && isLocale(session.user.locale) ? session.user.locale : isLocale(cookieLocale) ? cookieLocale : DEFAULT_LOCALE;
  const cookieTheme = jar.get("nexora_theme")?.value;
  const theme = session?.user.theme ?? (cookieTheme === "dark" || cookieTheme === "light" ? cookieTheme : "system");
  const prefs = session?.user.preferences;

  return (
    <html lang={locale} dir={dirOf(locale)} data-theme={theme} data-font={prefs?.fontSize ?? "md"} data-density={prefs?.density ?? "comfortable"} suppressHydrationWarning>
      <body>
        <I18nProvider locale={locale} dict={getDictionary(locale)}>
          <ErrorReporter />
          {children}
        </I18nProvider>
        <script
          nonce={nonce}
          // Registers the PWA service worker (static, same-origin script).
          dangerouslySetInnerHTML={{
            __html: "if('serviceWorker' in navigator){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})}",
          }}
        />
      </body>
    </html>
  );
}
