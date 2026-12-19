import "server-only";
import type { Session } from "./auth";
import { getSettings } from "./settings";
import { availableModels } from "./ai/registry";
import { configuredSearchBackends } from "./ai/search";
import { dailyLimit, tokensUsedToday } from "./usage";
import { assistantIconUrl } from "./brand";
import { getEditionMap, resolveEditions } from "./editions";
import type { Bootstrap } from "@/lib/types";

export async function bootstrapFor(session: Session): Promise<Bootstrap> {
  const settings = await getSettings();
  const user = session.user;
  const [models, used, limit, assistantIcon, editionMap] = await Promise.all([
    availableModels(),
    tokensUsedToday(user.id),
    dailyLimit(user.id, user.role, settings),
    assistantIconUrl(),
    getEditionMap(),
  ]);
  return {
    user,
    features: settings.features,
    limits: { maxUploadMb: settings.limits.max_upload_mb, maxFilesPerMessage: settings.limits.max_files_per_message },
    search: { external: configuredSearchBackends().length > 0, mode: settings.search.provider },
    models,
    usage: { usedToday: used, dailyLimit: limit },
    brand: { assistantIcon },
    editions: resolveEditions(editionMap, models),
  };
}
