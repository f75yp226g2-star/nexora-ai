import "server-only";
/**
 * One chat turn: validation, persistence of the user message, the model call and persistence of
 * the reply. Shared by /api/chat (typed messages) and /api/voice/turn (spoken messages).
 */
import crypto from "node:crypto";
import { z } from "zod";
import { asSystem, asUser, many, one } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { enforce } from "@/lib/server/rate-limit";
import type { SessionUser } from "@/lib/server/auth";
import type { PlatformSettings } from "@/lib/server/settings";
import { assertWithinQuota, recordUsage } from "@/lib/server/usage";
import { moderateInput } from "@/lib/server/moderation";
import { captureError, log } from "@/lib/server/log";
import { readDecrypted } from "@/lib/server/files";
import { estimateCost, providerImpl, resolveModel } from "@/lib/server/ai/registry";
import { EDITIONS } from "@/lib/editions";
import { getEditionMap } from "@/lib/server/editions";
import { buildContext, buildSystemPrompt, searchBlock, type FileRec, type HistoryMsg } from "@/lib/server/ai/context";
import { configuredSearchBackends, webSearch } from "@/lib/server/ai/search";
import { ProviderError, type Source } from "@/lib/server/ai/types";
import { assertConversation, FILE_COLS, loadHistory, titleFrom } from "@/lib/server/conversations";
import { isLocale, detectScriptLocale } from "@/lib/i18n/config";

export const chatInputSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().max(100_000).default(""),
  fileIds: z.array(z.string().uuid()).max(20).default([]),
  modelId: z.string().uuid().optional(),
  /** Edition picked in the edition selector; used only when no explicit model is sent. */
  edition: z.enum(EDITIONS).optional(),
  reasoning: z.boolean().default(false),
  webSearch: z.boolean().default(false),
  temporary: z.boolean().default(false),
  regenerate: z.boolean().default(false),
  /** Only for temporary chats, which are never stored server-side. */
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(100_000) }))
    .max(200)
    .default([]),
  /** Live voice conversation: short, spoken-style replies in this language. */
  voice: z.enum(["ar", "en"]).optional(),
});
export type ChatInput = z.infer<typeof chatInputSchema>;

export type ChatEvent =
  | { t: "start"; conversationId: string | null; userMessageId: string | null; assistantMessageId: string | null; title?: string; model: { id: string; name: string } }
  | { t: "notice"; code: string; files?: string[] }
  | { t: "sources"; sources: Source[] }
  | { t: "reasoning"; text: string }
  | { t: "text"; text: string }
  | { t: "done"; status: string; usage: { input: number; output: number } }
  | { t: "error"; code: string };

export type ChatTurn = {
  model: { id: string; name: string };
  /** Run the model call, sending events as they happen. Never throws; errors become events. */
  run(send: (e: ChatEvent) => void): Promise<void>;
  abort(): void;
};

/** Validate and prepare a turn. Throws AppError (sent as a JSON error) before anything streams. */
export async function beginChatTurn(user: SessionUser, settings: PlatformSettings, input: ChatInput, signal: AbortSignal): Promise<ChatTurn> {
  await enforce(`chat:${user.id}`, settings.limits.requests_per_minute, 60);
  await assertWithinQuota(user.id, user.role, settings);

  const persist = !input.temporary && user.saveHistory;
  if (input.fileIds.length && !settings.features.file_upload) throw new AppError("feature_disabled", 403);
  if (input.fileIds.length > settings.limits.max_files_per_message) throw new AppError("too_many_files");

  const editionModel = !input.modelId && input.edition ? (await getEditionMap())[input.edition] ?? null : null;
  const resolved = await resolveModel(input.modelId ?? editionModel ?? user.defaultModelId, "chat");
  if (!resolved) throw new AppError("model_unavailable", 400);
  const { model, provider } = resolved;

  // ---- Load and validate state (RLS-scoped to this user) ----
  let conversationId = input.conversationId ?? null;
  let title: string | undefined;
  let userText = input.message;
  let currentFiles: FileRec[] = [];
  let history: HistoryMsg[] = [];
  let userMessageId: string | null = null;

  await asUser(user, async (tx) => {
    if (input.regenerate) {
      if (!conversationId) throw new AppError("validation");
      await assertConversation(tx, conversationId);
      const { rows } = await loadHistory(tx, conversationId);
      const lastUser = [...rows].reverse().find((r) => r.role === "user");
      if (!lastUser) throw new AppError("validation");
      // Remove the previous answer(s) to the last user message, then answer it again.
      await tx.query("DELETE FROM messages WHERE conversation_id = $1 AND role = 'assistant' AND created_at >= $2", [conversationId, lastUser.created_at]);
      userText = lastUser.content;
      currentFiles = lastUser.attachments.length
        ? await many<FileRec>(tx, `SELECT ${FILE_COLS} FROM files WHERE id = ANY($1)`, [lastUser.attachments])
        : [];
      history = (await loadHistory(tx, conversationId)).history.slice(0, -1);
      userMessageId = lastUser.id;
      return;
    }

    if (input.fileIds.length) {
      currentFiles = await many<FileRec>(tx, `SELECT ${FILE_COLS} FROM files WHERE id = ANY($1)`, [input.fileIds]);
      if (currentFiles.length !== new Set(input.fileIds).size) throw new AppError("not_found", 404);
    }
    if (!userText.trim() && !currentFiles.length) throw new AppError("empty_message");

    if (conversationId) {
      await assertConversation(tx, conversationId);
      history = (await loadHistory(tx, conversationId)).history;
    } else if (!persist) {
      history = input.history.map((h) => ({ role: h.role, content: h.content, files: [] }));
    }
  });

  if (currentFiles.some((f) => f.kind === "image") && !model.supportsVision) throw new AppError("model_no_vision", 400);
  const reasoning = input.reasoning && model.supportsReasoning;

  const ac = new AbortController();
  if (signal.aborted) ac.abort();
  signal.addEventListener("abort", () => ac.abort(), { once: true });
  if (!input.regenerate) await moderateInput(user.id, userText, settings, ac.signal);

  // ---- Persist the user message ----
  if (persist && !input.regenerate) {
    await asUser(user, async (tx) => {
      if (!conversationId) {
        title = titleFrom(userText, currentFiles[0]?.filename ?? "");
        const c = await one<{ id: string }>(
          tx,
          "INSERT INTO conversations (user_id, title, model_id) VALUES ($1, $2, $3) RETURNING id",
          [user.id, title, model.id],
        );
        conversationId = c!.id;
      } else {
        await tx.query("UPDATE conversations SET updated_at = now(), model_id = $2 WHERE id = $1", [conversationId, model.id]);
      }
      const m = await one<{ id: string }>(
        tx,
        "INSERT INTO messages (conversation_id, user_id, role, content, attachments) VALUES ($1, $2, 'user', $3, $4) RETURNING id",
        [conversationId, user.id, userText, currentFiles.map((f) => f.id)],
      );
      userMessageId = m!.id;
      if (currentFiles.length) {
        await tx.query("UPDATE files SET conversation_id = $1 WHERE id = ANY($2) AND conversation_id IS NULL", [conversationId, currentFiles.map((f) => f.id)]);
      }
    });
  }

  const memories =
    user.memoryEnabled && settings.features.memory
      ? await asUser(user, (tx) => many<{ content: string }>(tx, "SELECT content FROM memories ORDER BY created_at LIMIT 100"))
      : [];
  const locale = isLocale(user.locale) ? user.locale : "en";
  const systemPrompt = buildSystemPrompt({
    locale: detectScriptLocale(userText) ?? locale,
    displayName: user.displayName,
    customInstructions: user.customInstructions,
    memories: memories.map((m) => m.content),
    now: new Date(),
    tone: user.preferences.tone,
    voice: input.voice,
  });

  const assistantMessageId = persist ? crypto.randomUUID() : null;

  return {
    model: { id: model.id, name: model.displayName },
    abort: () => ac.abort(),
    async run(send) {
    send({ t: "start", conversationId, userMessageId, assistantMessageId, title, model: { id: model.id, name: model.displayName } });

    let text = "";
    let reasoningText = "";
    let sources: Source[] = [];
    let status: "complete" | "stopped" | "error" | "refused" = "complete";
    let errorCode: string | null = null;
    let usage = { input: 0, output: 0 };
    let gotUsage = false;

    try {
      // ---- Web search ----
      let searchText: string | undefined;
      let nativeSearch = false;
      if (input.webSearch && settings.features.web_search) {
        const canNative = model.supportsNativeSearch && (provider.type === "anthropic" || provider.type === "google");
        const backends = configuredSearchBackends();
        const pref = settings.search.provider;
        const backend = pref === "tavily" || pref === "brave" ? (backends.includes(pref) ? pref : null) : backends[0] ?? null;
        if (canNative && (pref === "auto" || pref === "native")) {
          nativeSearch = true;
        } else if (backend && pref !== "native") {
          try {
            const results = await webSearch(backend, userText, settings.search.max_results, ac.signal);
            sources = results.map(({ title: t, url }) => ({ title: t, url }));
            if (results.length) {
              send({ t: "sources", sources });
              searchText = searchBlock(userText, results);
            }
            void recordUsage({ userId: user.id, modelId: null, modelLabel: backend, providerType: backend, kind: "search", tokensIn: 0, tokensOut: 0, costUsd: 0, success: true });
          } catch (e) {
            if (ac.signal.aborted) throw e;
            await captureError("search", e);
            send({ t: "notice", code: "search_failed" });
          }
        } else {
          send({ t: "notice", code: "search_not_configured" });
        }
      }

      const ctx = await buildContext({
        model,
        systemPrompt,
        maxOutputTokens: model.maxOutputTokens,
        history,
        current: { role: "user", content: userText, files: currentFiles },
        searchText,
        loadImage: async (f) => (await readDecrypted(f.storage_key)).toString("base64"),
      });
      if (ctx.truncatedFiles.length) send({ t: "notice", code: "truncated", files: ctx.truncatedFiles });
      if (ctx.droppedHistory) send({ t: "notice", code: "history_trimmed" });

      const impl = providerImpl(provider.type);
      for await (const ev of impl.stream({
        provider, model, system: systemPrompt, messages: ctx.messages, reasoning, nativeSearch,
        maxTokens: model.maxOutputTokens, signal: ac.signal, userId: user.id,
      })) {
        if (ev.type === "text") {
          text += ev.text;
          send({ t: "text", text: ev.text });
        } else if (ev.type === "reasoning") {
          reasoningText += ev.text;
          send({ t: "reasoning", text: ev.text });
        } else if (ev.type === "sources") {
          sources = [...sources, ...ev.sources];
          send({ t: "sources", sources: ev.sources });
        } else if (ev.type === "usage") {
          usage = { input: ev.inputTokens, output: ev.outputTokens };
          gotUsage = true;
        } else if (ev.type === "refusal") {
          status = "refused";
        }
      }
    } catch (e) {
      if (ac.signal.aborted) {
        status = "stopped";
      } else {
        status = "error";
        errorCode = e instanceof ProviderError ? e.code : e instanceof AppError ? e.code : "internal";
        if (!(e instanceof ProviderError) || e.code === "provider_bad_request") await captureError("chat", e, { model: model.modelId, provider: provider.type });
        else log("warn", "provider error", { code: e.code, provider: provider.type, detail: e.detail.slice(0, 300) });
        send({ t: "error", code: errorCode });
      }
    }

    // Aborted streams report no usage; estimate so quotas can't be bypassed by stopping early.
    if (!gotUsage) usage = { input: usage.input, output: Math.ceil((text.length + reasoningText.length) / 3) };
    const cost = estimateCost(model, usage.input, usage.output);
    try {
      await recordUsage({
        userId: user.id, modelId: model.id, modelLabel: model.displayName, providerType: provider.type, kind: "chat",
        tokensIn: usage.input, tokensOut: usage.output, costUsd: cost, success: status === "complete" || status === "stopped",
      });
      if (persist && conversationId) {
        await asSystem((tx) =>
          tx.query(
            `INSERT INTO messages (id, conversation_id, user_id, role, content, reasoning, sources, model_id, model_label, status, error_code, tokens_in, tokens_out)
             VALUES ($1, $2, $3, 'assistant', $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
            [assistantMessageId, conversationId, user.id, text, reasoningText || null, JSON.stringify(dedupe(sources)), model.id, model.displayName, status, errorCode, usage.input, usage.output],
          ),
        );
      }
    } catch (e) {
      await captureError("chat.persist", e);
    }
    send({ t: "done", status, usage });
    },
  };
}

function dedupe(sources: Source[]) {
  const seen = new Set<string>();
  return sources.filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true))).map(({ title, url }) => ({ title, url }));
}
