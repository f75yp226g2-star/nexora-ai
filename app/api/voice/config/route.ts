import { ok, route } from "@/lib/server/api";
import { AppError } from "@/lib/server/errors";
import { getSettings } from "@/lib/server/settings";
import { voiceConfig } from "@/lib/server/voice";

export const dynamic = "force-dynamic";

/** What Voice Mode can use on this server (no keys or provider internals). */
export const GET = route({ auth: "user" }, async () => {
  const settings = await getSettings();
  if (!settings.features.voice) throw new AppError("feature_disabled", 403);
  return ok(await voiceConfig());
});
