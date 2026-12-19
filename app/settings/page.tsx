import { requirePageSession } from "@/lib/server/guards";
import { bootstrapFor } from "@/lib/server/bootstrap";
import { SettingsClient } from "./settings-client";

export default async function SettingsPage() {
  const s = await requirePageSession();
  return <SettingsClient boot={await bootstrapFor(s)} />;
}
