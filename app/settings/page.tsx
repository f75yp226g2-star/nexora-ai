import { Suspense } from "react";
import { requirePageSession } from "@/lib/server/guards";
import { bootstrapFor } from "@/lib/server/bootstrap";
import { SettingsClient } from "./settings-client";

export default async function SettingsPage() {
  const s = await requirePageSession();
  const boot = await bootstrapFor(s);
  return (
    <Suspense>
      <SettingsClient boot={boot} />
    </Suspense>
  );
}
