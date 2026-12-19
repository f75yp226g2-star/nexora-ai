import { redirect } from "next/navigation";
import { currentSession } from "@/lib/server/auth";
import { getSettings } from "@/lib/server/settings";
import { availableModels } from "@/lib/server/ai/registry";
import { getEditionMap, resolveEditions } from "@/lib/server/editions";
import { WelcomeGate } from "@/components/welcome-gate";

export const dynamic = "force-dynamic";

/**
 * Welcome gate: the first screen for visitors who are not signed in. Signed-in users go
 * straight to the chat unless they open it on purpose (/?welcome=1, e.g. to switch editions).
 */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await currentSession();
  const sp = await searchParams;
  if (s?.mfaPending) redirect("/mfa");
  if (s && !sp.welcome) {
    const edition = typeof sp.edition === "string" ? `?edition=${encodeURIComponent(sp.edition)}` : "";
    redirect(`/chat${edition}`);
  }
  const [settings, models, map] = await Promise.all([getSettings(), availableModels(), getEditionMap()]);
  const name = s ? (s.user.isGuest ? null : s.user.displayName.trim().split(/\s+/)[0] || s.user.email) : null;
  return (
    <WelcomeGate
      editions={resolveEditions(map, models)}
      guestEnabled={settings.features.guest_access}
      registrationOpen={settings.features.registration_open}
      signedInName={s ? name ?? "" : null}
    />
  );
}
