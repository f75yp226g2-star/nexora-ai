import crypto from "node:crypto";
import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asUser, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import { getSettings } from "@/lib/server/settings";
import { assertImageQuota, recordUsage } from "@/lib/server/usage";
import { moderateInput } from "@/lib/server/moderation";
import { sha256 } from "@/lib/server/crypto";
import { detectFile, storeEncrypted } from "@/lib/server/files";
import { estimateCost, resolveModel } from "@/lib/server/ai/registry";
import { openaiGenerateImage } from "@/lib/server/ai/openai";
import { googleGenerateImage } from "@/lib/server/ai/google";
import { ProviderError } from "@/lib/server/ai/types";
import { assertConversation, titleFrom } from "@/lib/server/conversations";
import { captureError } from "@/lib/server/log";

export const runtime = "nodejs";
export const maxDuration = 180;

const schema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  conversationId: z.string().uuid().optional(),
  temporary: z.boolean().default(false),
});

/**
 * Image generation through a configured image model: Google Gemini / Imagen, the OpenAI
 * Images API, or an OpenAI-compatible server. With no image model enabled, the request
 * fails with "image_model_missing" (the UI explains how an admin enables one).
 */
export const POST = route({ auth: "user" }, async ({ req, session }) => {
  const user = session.user;
  const settings = await getSettings();
  if (!settings.features.image_generation) throw new AppError("feature_disabled", 403);
  await enforce(`image:${user.id}`, 5, 60);
  const input = await body(req, schema);
  await assertImageQuota(user.id, settings);

  const resolved = await resolveModel(null, "image");
  if (!resolved) throw new AppError("image_model_missing", 400);
  const { model, provider } = resolved;
  const generate =
    provider.type === "google" ? googleGenerateImage
    : provider.type === "openai" || provider.type === "openai_compatible" ? openaiGenerateImage
    : null;
  if (!generate) throw new AppError("image_provider_unsupported", 400, { provider: provider.type });

  await moderateInput(user.id, input.prompt, settings, req.signal);
  const persist = !input.temporary && user.saveHistory;

  let result;
  try {
    result = await generate(provider, model.modelId, input.prompt, AbortSignal.any([req.signal, AbortSignal.timeout(170_000)]));
  } catch (e) {
    await recordUsage({ userId: user.id, modelId: model.id, modelLabel: model.displayName, providerType: provider.type, kind: "image", tokensIn: 0, tokensOut: 0, costUsd: 0, success: false });
    if (e instanceof ProviderError) {
      if (e.code === "provider_bad_request") await captureError("image", e, { model: model.modelId, provider: provider.type });
      // Blocked / no-image answers are about the prompt (422); everything else is the provider (502).
      throw new AppError(e.code, e.code === "image_blocked" || e.code === "image_no_output" ? 422 : 502, { model: model.displayName });
    }
    if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw new AppError("timeout", 504);
    await captureError("image", e, { model: model.modelId, provider: provider.type });
    throw e;
  }
  const detected = detectFile(result.bytes, "image.png"); // never trust the provider's MIME type
  if (detected.kind !== "image") throw new AppError("provider_bad_request", 502);

  const fileId = crypto.randomUUID();
  const storageKey = await storeEncrypted(user.id, fileId, result.bytes);
  await recordUsage({
    userId: user.id, modelId: model.id, modelLabel: model.displayName, providerType: provider.type, kind: "image",
    tokensIn: result.inputTokens, tokensOut: result.outputTokens, costUsd: estimateCost(model, result.inputTokens, result.outputTokens), success: true,
  });

  const out = await asUser(user, async (tx) => {
    let conversationId = input.conversationId ?? null;
    let title: string | undefined;
    if (persist) {
      if (conversationId) await assertConversation(tx, conversationId);
      else {
        title = titleFrom(input.prompt, "Image");
        conversationId = (await one<{ id: string }>(tx, "INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING id", [user.id, title]))!.id;
      }
    } else conversationId = null;
    const filename = `nexora-image-${fileId.slice(0, 8)}.${detected.ext}`;
    await tx.query(
      `INSERT INTO files (id, user_id, conversation_id, filename, mime, kind, size_bytes, sha256, storage_key, scan_status, meta)
       VALUES ($1, $2, $3, $4, $5, 'generated', $6, $7, $8, 'clean', $9)`,
      [fileId, user.id, conversationId, filename, detected.mime, result.bytes.length, sha256(result.bytes), storageKey, JSON.stringify({ prompt: input.prompt, revisedPrompt: result.revisedPrompt ?? null })],
    );
    const caption = result.revisedPrompt ?? "";
    let userMessageId: string | null = null;
    let assistantMessageId: string | null = null;
    if (persist && conversationId) {
      userMessageId = (await one<{ id: string }>(tx, "INSERT INTO messages (conversation_id, user_id, role, content) VALUES ($1, $2, 'user', $3) RETURNING id", [conversationId, user.id, input.prompt]))!.id;
      assistantMessageId = (await one<{ id: string }>(
        tx,
        "INSERT INTO messages (conversation_id, user_id, role, content, attachments, model_id, model_label) VALUES ($1, $2, 'assistant', $3, $4, $5, $6) RETURNING id",
        [conversationId, user.id, caption, [fileId], model.id, model.displayName],
      ))!.id;
      await tx.query("UPDATE conversations SET updated_at = now() WHERE id = $1", [conversationId]);
    }
    return {
      conversationId, title, userMessageId, assistantMessageId, caption,
      model: { id: model.id, name: model.displayName },
      file: { id: fileId, filename, mime: detected.mime, kind: "generated" },
    };
  });
  return ok(out);
});
