import { body, ok, route } from "@/lib/server/api";
import { asUser } from "@/lib/server/db";
import { audit } from "@/lib/server/log";
import { availableModels } from "@/lib/server/ai/registry";
import { editionMapSchema, getEditionMap, resolveEditions, saveEditionMap } from "@/lib/server/editions";

/** Edition → model mapping (Admin → Settings → Editions). */
export const GET = route({ auth: "admin" }, async () => {
  const [map, models] = await Promise.all([getEditionMap(), availableModels()]);
  return ok({ map, editions: resolveEditions(map, models), models: models.filter((m) => m.kind === "chat") });
});

export const PUT = route({ auth: "admin" }, async ({ req, session, ip }) => {
  const map = await body(req, editionMapSchema);
  await asUser(session.user, async (tx) => {
    await saveEditionMap(tx, map, session.user.id);
    await audit(tx, { actorId: session.user.id, action: "admin.editions_updated", targetType: "settings", metadata: map, ip });
  });
  const models = await availableModels();
  return ok({ map, editions: resolveEditions(map, models) });
});
