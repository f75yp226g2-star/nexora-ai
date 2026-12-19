import { body, ok, route } from "@/lib/server/api";
import { asUser } from "@/lib/server/db";
import { audit } from "@/lib/server/log";
import { getSettings, saveSettings, settingsSchema } from "@/lib/server/settings";
import { configuredSearchBackends } from "@/lib/server/ai/search";

export const GET = route({ auth: "admin" }, async () => {
  return ok({ settings: await getSettings(), searchBackends: configuredSearchBackends() });
});

export const PUT = route({ auth: "admin" }, async ({ req, session, ip }) => {
  const input = await body(req, settingsSchema);
  input.moderation.blocked_terms = [...new Set(input.moderation.blocked_terms.map((t) => t.trim()).filter(Boolean))];
  await asUser(session.user, async (tx) => {
    await saveSettings(tx, input, session.user.id);
    await audit(tx, { actorId: session.user.id, action: "admin.settings_updated", targetType: "settings", metadata: { features: input.features, limits: input.limits, search: input.search, blockedTerms: input.moderation.blocked_terms.length }, ip });
  });
  return ok({ settings: input });
});
