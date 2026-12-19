import { body, ok, route } from "@/lib/server/api";
import { asUser } from "@/lib/server/db";
import { audit } from "@/lib/server/log";
import { assistantIconUrl, brandIconInput, deleteIcon, saveIcon } from "@/lib/server/brand";

export const GET = route({ auth: "admin" }, async () => ok({ assistantIcon: await assistantIconUrl() }));

/** Upload a new assistant icon (base64 JSON body; SVG, PNG, WebP or JPEG up to 256 KB). */
export const PUT = route({ auth: "admin" }, async ({ req, session, ip }) => {
  const input = await body(req, brandIconInput);
  const buf = Buffer.from(input.data, "base64");
  await asUser(session.user, async (tx) => {
    await saveIcon(tx, input.mime, buf, session.user.id);
    await audit(tx, { actorId: session.user.id, action: "admin.brand_icon_updated", targetType: "settings", metadata: { mime: input.mime, bytes: buf.length }, ip });
  });
  return ok({ assistantIcon: await assistantIconUrl() });
});

/** Remove the uploaded icon (falls back to public/assets or the built-in emblem). */
export const DELETE = route({ auth: "admin" }, async ({ session, ip }) => {
  await asUser(session.user, async (tx) => {
    await deleteIcon(tx);
    await audit(tx, { actorId: session.user.id, action: "admin.brand_icon_removed", targetType: "settings", ip });
  });
  return ok({ assistantIcon: await assistantIconUrl() });
});
