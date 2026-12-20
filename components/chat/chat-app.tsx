"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon, Logo } from "../icons";
import { AssistantAvatar, BrandContext } from "../brand-mark";
import { PreferencesProvider, usePreferences } from "../preferences-provider";
import { SettingsSheet, type SettingsPage } from "../settings/settings-sheet";
import { Alert, Dialog, Field, Menu, Spinner } from "../ui";
import { Sidebar } from "./sidebar";
import { MessageView } from "./message-view";
import { Composer, type Uploading } from "./composer";
import { ChatOptions } from "./chat-options";
import { FeedbackSheet, type FeedbackTarget } from "./feedback-sheet";
import { useVoiceMode } from "./voice-mode";
import { api, ApiError, ndjson, rawApi } from "@/lib/client/api";
import { speak, stopSpeaking, synthesisSupported } from "@/lib/client/speech";
import { detectScriptLocale, LOCALE_BCP47 } from "@/lib/i18n/config";
import { prepareUpload } from "@/lib/client/upload";
import { isImageRequest } from "@/lib/image-intent";
import { DEFAULT_EDITION, EDITION_STORAGE_KEY, isEdition, type EditionId } from "@/lib/editions";
import type { Bootstrap, ChatMsg, ConversationSummary, FileMeta, Source } from "@/lib/types";

type StreamEvent =
  | { t: "start"; conversationId: string | null; userMessageId: string | null; assistantMessageId: string | null; title?: string; model: { id: string; name: string } }
  | { t: "notice"; code: string; files?: string[] }
  | { t: "sources"; sources: Source[] }
  | { t: "reasoning"; text: string }
  | { t: "text"; text: string }
  | { t: "done"; status: ChatMsg["status"]; usage: { input: number; output: number } }
  | { t: "error"; code: string };

type ServerMessage = {
  id: string; role: "user" | "assistant"; content: string; reasoning: string | null; attachments: string[]; sources: Source[];
  model_label: string | null; status: ChatMsg["status"]; error_code: string | null;
};

const tempId = () => `tmp-${Math.random().toString(36).slice(2)}`;

export function ChatApp({ boot, initialConversationId }: { boot: Bootstrap; initialConversationId: string | null }) {
  return (
    <PreferencesProvider initial={boot.user.preferences}>
      <BrandContext.Provider value={boot.brand}>
        <ChatAppInner boot={boot} initialConversationId={initialConversationId} />
      </BrandContext.Provider>
    </PreferencesProvider>
  );
}

const SIDEBAR_KEY = "nexora_sidebar_collapsed";

function ChatAppInner({ boot, initialConversationId }: { boot: Bootstrap; initialConversationId: string | null }) {
  const { t, te, locale } = useI18n();
  const { prefs } = usePreferences();
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "1"), []);
  const toggleSidebar = () => {
    if (window.matchMedia("(min-width: 768px)").matches) {
      setCollapsed((c) => {
        localStorage.setItem(SIDEBAR_KEY, c ? "0" : "1");
        return !c;
      });
    } else setSidebarOpen(true);
  };
  const user = boot.user;
  const chatModels = useMemo(() => boot.models.filter((m) => m.kind === "chat"), [boot.models]);
  const hasImageModel = boot.models.some((m) => m.kind === "image");

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [convLoading, setConvLoading] = useState(true);
  const [archivedView, setArchivedView] = useState(false);
  const [search, setSearch] = useState("");
  const [activeId, setActiveId] = useState<string | null>(initialConversationId);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [loadingConv, setLoadingConv] = useState(Boolean(initialConversationId));
  const [notFound, setNotFound] = useState(false);
  const defaultModel = chatModels.find((m) => m.id === user.defaultModelId) ?? chatModels.find((m) => m.isDefault) ?? chatModels[0];
  const [modelId, setModelId] = useState<string | null>(defaultModel?.id ?? null);
  const [reasoning, setReasoning] = useState(false);
  const [webSearch, setWebSearch] = useState(false);
  const [imageMode, setImageMode] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const [attachments, setAttachments] = useState<FileMeta[]>([]);
  const [uploading, setUploading] = useState<Uploading[]>([]);
  const [busy, setBusy] = useState(false);
  /** Synchronous guard: React state updates are async, so a fast double submit could pass `busy`. */
  const busyRef = useRef(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [edition, setEdition] = useState<EditionId>(DEFAULT_EDITION);
  /** Read the next assistant reply aloud (voice mode). */
  const speakReply = useRef(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [canSpeak, setCanSpeak] = useState(false);
  const [prefill, setPrefill] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<ConversationSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ConversationSummary | null>(null);
  const [reportTarget, setReportTarget] = useState<string | null>(null);
  const [feedbackTarget, setFeedbackTargetState] = useState<(FeedbackTarget & { key: number }) | null>(null);
  const setFeedbackTarget = useCallback((t: FeedbackTarget) => setFeedbackTargetState({ ...t, key: Date.now() }), []);
  const closeFeedback = useCallback(() => setFeedbackTargetState(null), []);

  const abortRef = useRef<AbortController | null>(null);
  /**
   * Bumped whenever the visible chat changes (new chat, open another one). Async work started
   * for an older view (loading a conversation, an image, a streamed reply) checks it before it
   * touches state, so a slow response can never pull the old chat back over a new one.
   */
  const viewRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const model = chatModels.find((m) => m.id === modelId) ?? null;
  const ephemeral = temporary || !user.saveHistory;

  useEffect(() => setCanSpeak(boot.features.voice && synthesisSupported()), [boot.features.voice]);
  useEffect(() => {
    if (!toast) return;
    const h = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(h);
  }, [toast]);

  // ---- Edition: URL (?edition=) → localStorage → default; sent with every chat request ----
  const applyEdition = useCallback(
    (id: EditionId, opts: { pickModel: boolean }) => {
      setEdition(id);
      try {
        localStorage.setItem(EDITION_STORAGE_KEY, id);
      } catch {
        /* storage blocked (private mode): the choice still applies to this tab */
      }
      const url = new URL(location.href);
      url.searchParams.set("edition", id);
      history.replaceState(history.state, "", url.pathname + url.search);
      const mapped = boot.editions.find((e) => e.id === id)?.model;
      if (opts.pickModel && mapped && chatModels.some((m) => m.id === mapped.id)) setModelId(mapped.id);
    },
    [boot.editions, chatModels],
  );
  useEffect(() => {
    const fromUrl = new URLSearchParams(location.search).get("edition");
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(EDITION_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    const id = isEdition(fromUrl) ? fromUrl : isEdition(stored) ? stored : DEFAULT_EDITION;
    // An open conversation keeps the model it was using.
    applyEdition(id, { pickModel: !initialConversationId && (isEdition(fromUrl) || isEdition(stored)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Conversation list ----
  const loadConversations = useCallback(async () => {
    try {
      const q = new URLSearchParams({ archived: archivedView ? "1" : "0" });
      if (search.trim()) q.set("q", search.trim());
      const r = await api<{ conversations: ConversationSummary[] }>(`/api/conversations?${q}`);
      setConversations(r.conversations);
    } catch (e) {
      setBanner(te(e));
    } finally {
      setConvLoading(false);
    }
  }, [archivedView, search, te]);

  useEffect(() => {
    const h = setTimeout(loadConversations, search ? 250 : 0);
    return () => clearTimeout(h);
  }, [loadConversations, search]);

  // ---- Open a conversation ----
  const openConversation = useCallback(
    async (id: string, push = true) => {
      const view = ++viewRef.current;
      abortRef.current?.abort();
      stopSpeaking();
      setSpeakingId(null);
      setActiveId(id);
      setNotFound(false);
      setLoadingConv(true);
      setSidebarOpen(false);
      setAttachments([]);
      setTemporary(false);
      setImageMode(false);
      if (push) history.pushState(null, "", `/chat/${id}${location.search}`);
      try {
        const r = await api<{ conversation: { model_id: string | null }; messages: ServerMessage[]; files: FileMeta[]; feedback?: Record<string, 1 | -1> }>(`/api/conversations/${id}`);
        if (view !== viewRef.current) return; // the user moved on (e.g. tapped New chat) while this loaded
        const files = new Map(r.files.map((f) => [f.id, f]));
        setMessages(
          r.messages.map((m) => ({
            id: m.id, role: m.role, content: m.content, reasoning: m.reasoning, sources: m.sources ?? [], modelLabel: m.model_label,
            status: m.status, errorCode: m.error_code, persisted: true, feedback: r.feedback?.[m.id] ?? null,
            attachments: m.attachments.map((a) => files.get(a)).filter((f): f is FileMeta => Boolean(f)),
          })),
        );
        if (r.conversation.model_id && chatModels.some((m) => m.id === r.conversation.model_id)) setModelId(r.conversation.model_id);
        stickToBottom.current = true;
      } catch (e) {
        if (view !== viewRef.current) return;
        if (e instanceof ApiError && (e.status === 404 || e.code === "validation")) setNotFound(true);
        else setBanner(te(e));
        setMessages([]);
      } finally {
        if (view === viewRef.current) setLoadingConv(false);
      }
    },
    [chatModels, te],
  );

  useEffect(() => {
    if (initialConversationId) void openConversation(initialConversationId, false);
    const onPop = () => {
      const m = location.pathname.match(/^\/chat\/([0-9a-f-]{36})$/);
      if (m) void openConversation(m[1], false);
      else newChat(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const newChat = useCallback((push = true) => {
    // Side effects that touch browser APIs are isolated so one failure (e.g. speech synthesis or
    // history on an unusual WebView) is logged and never stops the reset itself.
    const safe = (step: string, fn: () => void) => {
      try {
        fn();
      } catch (e) {
        console.error(`[new-chat] ${step} failed:`, e);
      }
    };
    viewRef.current++;
    safe("abort", () => abortRef.current?.abort());
    abortRef.current = null;
    busyRef.current = false;
    setBusy(false);
    safe("stop speaking", stopSpeaking);
    setSpeakingId(null);
    setActiveId(null);
    setMessages([]);
    setNotFound(false);
    setLoadingConv(false);
    setBanner(null);
    setPrefill(null);
    setAttachments([]);
    setImageMode(false);
    setSidebarOpen(false);
    stickToBottom.current = true;
    safe("scroll", () => scrollRef.current?.scrollTo({ top: 0 }));
    if (push) safe("history", () => history.pushState(null, "", `/chat${location.search}`));
  }, []);

  // Keyboard shortcut: Ctrl/Cmd + Shift + O starts a new chat.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        newChat();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newChat]);

  // ---- Auto-scroll ----
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current && messages.length) el.scrollTop = el.scrollHeight;
  }, [messages]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  // ---- Uploads ----
  // Each file is checked and (for large / HEIC photos) converted in the browser first, then
  // uploaded; every failure shows the file name with the specific reason.
  const uploadFiles = async (files: File[]) => {
    const room = boot.limits.maxFilesPerMessage - attachments.length - uploading.length;
    if (files.length > room) setBanner(t("errors.too_many_files"));
    const errors: string[] = [];
    await Promise.all(
      files.slice(0, Math.max(0, room)).map(async (original) => {
        const entry = { id: tempId(), name: original.name };
        setUploading((u) => [...u, entry]);
        try {
          const file = await prepareUpload(original, boot.limits.maxUploadMb);
          const fd = new FormData();
          fd.append("file", file, file.name);
          const r = await api<{ file: FileMeta }>("/api/files", { body: fd });
          if (r.file.kind === "image" && model && !model.vision) setToast(t("chat.imagesUnsupported"));
          setAttachments((a) => [...a, r.file]);
        } catch (e) {
          errors.push(`${original.name}: ${te(e)}`);
        } finally {
          setUploading((u) => u.filter((x) => x.id !== entry.id));
        }
      }),
    );
    if (errors.length) setBanner(errors.join("\n"));
  };

  const removeAttachment = (id: string) => {
    setAttachments((a) => a.filter((f) => f.id !== id));
    api(`/api/files/${id}`, { method: "DELETE" }).catch(() => {});
  };

  // ---- Chat streaming ----
  const patchMsg = (id: string, fn: (m: ChatMsg) => ChatMsg) => setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));

  const streamChat = async (opts: { text: string; files: FileMeta[]; regenerate?: boolean; historyBase?: ChatMsg[] }) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBanner(null);
    setBusy(true);
    stickToBottom.current = true;
    const assistantTmp = tempId();
    const base = opts.historyBase ?? messages;
    const userMsg: ChatMsg | null = opts.regenerate
      ? null
      : { id: tempId(), role: "user", content: opts.text, attachments: opts.files, sources: [], status: "complete", persisted: false };
    setMessages([...base, ...(userMsg ? [userMsg] : []), { id: assistantTmp, role: "assistant", content: "", attachments: [], sources: [], status: "streaming", persisted: false, modelLabel: model?.name }]);

    const ac = new AbortController();
    abortRef.current = ac;
    const view = viewRef.current;
    let assistantId = assistantTmp;
    // With "Stream responses" off, text is collected and shown once the reply is complete.
    const live = prefs.streamResponses;
    let held = "";
    let heldReasoning = "";
    let fullText = "";
    const flush = () => {
      if (!held && !heldReasoning) return;
      const text = held;
      const reasoningText = heldReasoning;
      held = "";
      heldReasoning = "";
      patchMsg(assistantId, (m) => ({ ...m, content: m.content + text, reasoning: reasoningText ? (m.reasoning ?? "") + reasoningText : m.reasoning }));
    };
    try {
      const res = await rawApi("/api/chat", {
        json: {
          conversationId: ephemeral ? undefined : activeId ?? undefined,
          message: opts.text,
          fileIds: opts.files.map((f) => f.id),
          modelId: modelId ?? undefined,
          edition,
          reasoning: reasoning && Boolean(model?.reasoning),
          webSearch: webSearch && canSearch,
          temporary: ephemeral,
          regenerate: Boolean(opts.regenerate) && !ephemeral,
          history: ephemeral ? base.filter((m) => m.content && m.status !== "error").map((m) => ({ role: m.role, content: m.content })) : [],
        },
        signal: ac.signal,
      });
      for await (const ev of ndjson<StreamEvent>(res)) {
        if (view !== viewRef.current) break;
        if (ev.t === "start") {
          if (ev.assistantMessageId) {
            const realId = ev.assistantMessageId;
            setMessages((ms) => ms.map((m) => (m.id === assistantTmp ? { ...m, id: realId } : userMsg && m.id === userMsg.id && ev.userMessageId ? { ...m, id: ev.userMessageId, persisted: true } : m)));
            assistantId = realId;
          }
          if (ev.conversationId && !activeId) {
            setActiveId(ev.conversationId);
            history.replaceState(null, "", `/chat/${ev.conversationId}${location.search}`);
            const summary: ConversationSummary = { id: ev.conversationId, title: ev.title ?? "", archived: false, pinned: false, updated_at: new Date().toISOString() };
            setConversations((cs) => [summary, ...cs.filter((c) => c.id !== summary.id)]);
          }
        } else if (ev.t === "text") {
          fullText += ev.text;
          if (live) patchMsg(assistantId, (m) => ({ ...m, content: m.content + ev.text }));
          else held += ev.text;
        } else if (ev.t === "reasoning") {
          if (live) patchMsg(assistantId, (m) => ({ ...m, reasoning: (m.reasoning ?? "") + ev.text }));
          else heldReasoning += ev.text;
        } else if (ev.t === "sources") {
          patchMsg(assistantId, (m) => ({ ...m, sources: [...m.sources, ...ev.sources.filter((s) => !m.sources.some((x) => x.url === s.url))] }));
        } else if (ev.t === "notice") {
          patchMsg(assistantId, (m) => ({ ...m, notices: [...(m.notices ?? []), { code: ev.code, files: ev.files }] }));
        } else if (ev.t === "error") {
          flush();
          patchMsg(assistantId, (m) => ({ ...m, status: "error", errorCode: ev.code }));
        } else if (ev.t === "done") {
          flush();
          const persisted = !ephemeral;
          patchMsg(assistantId, (m) => ({ ...m, status: m.status === "error" ? "error" : ev.status, persisted }));
          if (speakReply.current && fullText && synthesisSupported()) {
            const id = assistantId;
            setSpeakingId(id);
            speak(fullText, LOCALE_BCP47[detectScriptLocale(fullText) ?? locale], () => setSpeakingId((cur) => (cur === id ? null : cur)));
          }
        }
      }
      if (!ephemeral) setConversations((cs) => cs.map((c) => (c.id === activeId ? { ...c, updated_at: new Date().toISOString() } : c)));
    } catch (e) {
      if (view !== viewRef.current) return;
      if ((e as Error).name === "AbortError") {
        flush();
        patchMsg(assistantId, (m) => ({ ...m, status: "stopped" }));
      } else {
        const code = e instanceof ApiError ? e.code : "network";
        // A rejected request leaves nothing on the server: drop the optimistic user message, keep the text.
        setMessages((ms) => ms.filter((m) => m.id !== assistantId && m.id !== userMsg?.id));
        if (userMsg) {
          setPrefill(opts.text);
          setAttachments(opts.files);
        }
        setBanner(te(e instanceof ApiError ? e : code));
      }
    } finally {
      // A newer view (New chat / another conversation) already reset these.
      if (view === viewRef.current) {
        abortRef.current = null;
        speakReply.current = false;
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const generateImage = async (prompt: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBanner(null);
    setBusy(true);
    const userMsg: ChatMsg = { id: tempId(), role: "user", content: prompt, attachments: [], sources: [], status: "complete", persisted: false };
    const pending: ChatMsg = { id: tempId(), role: "assistant", content: "", attachments: [], sources: [], status: "streaming", persisted: false, notices: [] };
    setMessages((ms) => [...ms, userMsg, pending]);
    const ac = new AbortController();
    abortRef.current = ac;
    const view = viewRef.current;
    try {
      const r = await api<{ conversationId: string | null; title?: string; userMessageId: string | null; assistantMessageId: string | null; caption: string; file: FileMeta; model?: { name: string } }>(
        "/api/images",
        { json: { prompt, conversationId: ephemeral ? undefined : activeId ?? undefined, temporary: ephemeral }, signal: ac.signal },
      );
      if (view !== viewRef.current) return;
      setMessages((ms) =>
        ms.map((m) =>
          m.id === pending.id
            ? { ...m, id: r.assistantMessageId ?? m.id, content: r.caption, attachments: [r.file], status: "complete", persisted: Boolean(r.assistantMessageId), modelLabel: r.model?.name ?? m.modelLabel }
            : m.id === userMsg.id
              ? { ...m, id: r.userMessageId ?? m.id, persisted: Boolean(r.userMessageId) }
              : m,
        ),
      );
      if (r.conversationId && !activeId) {
        setActiveId(r.conversationId);
        history.replaceState(null, "", `/chat/${r.conversationId}${location.search}`);
        setConversations((cs) => [{ id: r.conversationId!, title: r.title ?? prompt.slice(0, 60), archived: false, pinned: false, updated_at: new Date().toISOString() }, ...cs]);
      }
    } catch (e) {
      if (view !== viewRef.current) return;
      setMessages((ms) => ms.filter((m) => m.id !== pending.id && m.id !== userMsg.id));
      if ((e as Error).name === "AbortError") return; // Stop pressed: the prompt is dropped like a stopped reply
      setPrefill(prompt);
      setBanner(te(e));
    } finally {
      if (view === viewRef.current) {
        abortRef.current = null;
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const send = (text: string, opts?: { voice?: boolean }) => {
    if (busyRef.current) return;
    // Image mode, or a clear "draw / generate an image of…" request when an image model exists.
    if (imageMode || (hasImageModel && boot.features.image_generation && !attachments.length && isImageRequest(text))) {
      setPrefill(null);
      return void generateImage(text);
    }
    speakReply.current = Boolean(opts?.voice);
    const files = attachments;
    setAttachments([]);
    setPrefill(null);
    void streamChat({ text, files });
  };

  // ---- Voice Mode: each spoken turn is a normal chat turn (same conversation, quota, moderation) ----
  const voice = useVoiceMode(locale, {
    context: () => ({
      modelId,
      edition,
      conversationId: ephemeral ? null : activeId,
      temporary: ephemeral,
      history: messages.filter((m) => m.content && m.status !== "error").map((m) => ({ role: m.role, content: m.content })),
    }),
    onTurnStart: (st) => {
      if (st.conversationId && !activeId) {
        setActiveId(st.conversationId);
        history.replaceState(null, "", `/chat/${st.conversationId}${location.search}`);
        const summary: ConversationSummary = { id: st.conversationId, title: st.title ?? "", archived: false, pinned: false, updated_at: new Date().toISOString() };
        setConversations((cs) => [summary, ...cs.filter((c) => c.id !== summary.id)]);
      }
    },
    onTurnEnd: (te2) => {
      if (!te2.userText && !te2.assistantText) return;
      const persisted = te2.persisted && !ephemeral;
      const msgs: ChatMsg[] = [];
      if (te2.userText) msgs.push({ id: te2.start?.userMessageId ?? tempId(), role: "user", content: te2.userText, attachments: [], sources: [], status: "complete", persisted: persisted && Boolean(te2.start?.userMessageId) });
      if (te2.assistantText || te2.status === "error") {
        msgs.push({
          id: te2.start?.assistantMessageId ?? tempId(), role: "assistant", content: te2.assistantText, attachments: [], sources: [],
          status: te2.status, persisted: persisted && Boolean(te2.start?.assistantMessageId), modelLabel: te2.start?.model.name ?? model?.name,
        });
      }
      stickToBottom.current = true;
      setMessages((ms) => [...ms, ...msgs]);
      if (persisted && activeId) setConversations((cs) => cs.map((c) => (c.id === activeId ? { ...c, updated_at: new Date().toISOString() } : c)));
    },
  });

  const regenerate = () => {
    const lastUserIdx = messages.map((m) => m.role).lastIndexOf("user");
    if (lastUserIdx < 0) return;
    const lastUser = messages[lastUserIdx];
    if (ephemeral || !lastUser.persisted) {
      // Temporary chats: resend the last user message with the history before it.
      void streamChat({ text: lastUser.content, files: lastUser.attachments, historyBase: messages.slice(0, lastUserIdx) });
    } else {
      void streamChat({ text: "", files: [], regenerate: true, historyBase: messages.slice(0, lastUserIdx + 1) });
    }
  };

  const onSpeak = (m: ChatMsg) => {
    if (speakingId === m.id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(m.id);
    const lang = LOCALE_BCP47[detectScriptLocale(m.content) ?? locale];
    speak(m.content, lang, () => setSpeakingId((cur) => (cur === m.id ? null : cur)));
  };

  // ---- Conversation actions ----
  const updateConversation = async (c: ConversationSummary, patch: Partial<Pick<ConversationSummary, "title" | "archived" | "pinned">>) => {
    try {
      await api(`/api/conversations/${c.id}`, { method: "PATCH", json: patch });
      if (patch.archived !== undefined) {
        setConversations((cs) => cs.filter((x) => x.id !== c.id));
        if (c.id === activeId && patch.archived) newChat();
      } else setConversations((cs) => cs.map((x) => (x.id === c.id ? { ...x, ...patch } : x)));
    } catch (e) {
      setBanner(te(e));
    }
  };

  const deleteConversation = async (c: ConversationSummary) => {
    try {
      await api(`/api/conversations/${c.id}`, { method: "DELETE" });
      setConversations((cs) => cs.filter((x) => x.id !== c.id));
      if (c.id === activeId) newChat();
    } catch (e) {
      setBanner(te(e));
    }
    setDeleteTarget(null);
  };

  const sendFeedback = async (id: string, rating: 1 | -1 | 0) => {
    const previous = messages.find((m) => m.id === id)?.feedback ?? null;
    patchMsg(id, (m) => ({ ...m, feedback: rating === 0 ? null : rating }));
    try {
      await api(`/api/messages/${id}/feedback`, { json: { rating } });
      if (rating !== 0) setToast(t("chat.feedbackThanks"));
    } catch (e) {
      patchMsg(id, (m) => ({ ...m, feedback: previous }));
      setBanner(te(e));
    }
  };

  const lastAssistantIdx = messages.map((m) => m.role).lastIndexOf("assistant");
  const canSearch = boot.features.web_search && Boolean(model && (model.nativeSearch || boot.search.external));
  const noModels = chatModels.length === 0;

  return (
    <div className="flex h-dvh overflow-hidden">
      <a href="#composer" className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded focus:bg-elev focus:p-2">{t("common.skipToContent")}</a>
      {sidebarOpen && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setSidebarOpen(false)} aria-hidden />}
      <div className={`fixed inset-y-0 start-0 z-40 transition-transform md:static ${collapsed ? "md:hidden" : ""} ${sidebarOpen ? "translate-x-0" : "max-md:ltr:-translate-x-full max-md:rtl:translate-x-full"}`}>
        <Sidebar
          user={user}
          conversations={conversations}
          activeId={activeId}
          archivedView={archivedView}
          search={search}
          loading={convLoading}
          onSearch={setSearch}
          onToggleArchived={() => setArchivedView((v) => !v)}
          onNew={() => newChat()}
          onOpen={(id) => void openConversation(id)}
          onRename={setRenameTarget}
          onPin={(c) => void updateConversation(c, { pinned: !c.pinned })}
          onArchive={(c) => void updateConversation(c, { archived: !c.archived })}
          onDelete={setDeleteTarget}
          onImages={
            hasImageModel && boot.features.image_generation
              ? () => {
                  newChat();
                  setImageMode(true);
                }
              : undefined
          }
          onClose={() => setSidebarOpen(false)}
          onCollapse={toggleSidebar}
          onOpenSettings={(page = "root") => { setSidebarOpen(false); setSettingsPage(page); }}
          onFeedback={() => { setSidebarOpen(false); setFeedbackTarget({ category: "bug", conversationId: activeId }); }}
        />
      </div>

      <main className="flex min-w-0 flex-1 flex-col" id="main">
        {/* Mobile-app style: a round menu button at the start, a frosted pill (new chat · •••) at the end, no title. */}
        <header className="no-print relative z-20 flex min-h-14 min-w-0 shrink-0 items-center justify-between gap-2 px-3 pt-[env(safe-area-inset-top)] sm:px-4" data-testid="chat-header">
          <div className={`glass ${collapsed ? "" : "md:invisible"}`}>
            <button type="button" className="glass-icon" onClick={toggleSidebar} aria-label={t("nav.toggleSidebar")} title={t("nav.toggleSidebar")}>
              <Icon.Menu size={20} />
            </button>
          </div>
          <div className="glass">
            <button type="button" className="glass-icon" onClick={() => newChat()} aria-label={t("nav.newChat")} title={t("nav.newChat")} data-testid="header-new-chat">
              <Icon.NewChat size={19} />
            </button>
            <ChatOptions
              choice={{
                editions: boot.editions,
                edition,
                onEdition: (id) => applyEdition(id, { pickModel: true }),
                models: chatModels.map((m) => ({ id: m.id, name: m.name, provider: m.provider })),
                modelId,
                onModel: setModelId,
                fallbackModel: model?.name ?? defaultModel?.name ?? null,
              }}
              showModel={!noModels}
              modelDisabled={busy}
              temporary={!activeId && user.saveHistory ? { on: temporary, toggle: () => setTemporary((v) => !v) } : undefined}
              exports={
                activeId && !ephemeral && messages.length > 0
                  ? [
                      { label: t("chat.exportMd"), onSelect: () => (window.location.href = `/api/conversations/${activeId}/export?format=md`) },
                      { label: t("chat.exportDocx"), onSelect: () => (window.location.href = `/api/conversations/${activeId}/export?format=docx`) },
                      { label: t("chat.exportJson"), onSelect: () => (window.location.href = `/api/conversations/${activeId}/export?format=json`) },
                      { label: t("chat.print"), onSelect: () => window.open(`/print/${activeId}`, "_blank") },
                    ]
                  : []
              }
            />
          </div>
        </header>

        <div ref={scrollRef} onScroll={onScroll} className="scrollbar-thin flex-1 overflow-y-auto" aria-live="polite" aria-busy={busy}>
          <div className="mx-auto w-full max-w-3xl px-4 pb-8 pt-4 sm:px-6">
            {ephemeral && !activeId && (
              <p className="mx-auto mb-4 flex max-w-md items-start justify-center gap-2 text-center text-xs leading-relaxed text-muted" data-testid="temporary-note">
                <Icon.Ghost size={14} className="mt-0.5 shrink-0" />
                <span>{user.saveHistory ? t("chat.temporaryHelp") : t("chat.historyOff")}</span>
              </p>
            )}
            {noModels ? (
              <div className="mt-16 text-center">
                <Logo size={56} />
                <h1 className="mt-4 text-xl font-semibold">{t("chat.noModels")}</h1>
                <p className="mt-2 text-muted">{user.role === "admin" ? t("chat.noModelsAdmin") : t("chat.noModelsUser")}</p>
                {user.role === "admin" && <a className="btn btn-primary mt-5" href="/admin/providers">{t("chat.configure")}</a>}
              </div>
            ) : loadingConv ? (
              <div className="mt-16 flex justify-center text-muted"><Spinner /></div>
            ) : notFound ? (
              <div className="mt-16 text-center text-muted">{t("chat.notFound")}</div>
            ) : messages.length === 0 ? (
              <div className="mt-[4vh] text-center sm:mt-[11vh]">
                <div className="mx-auto w-fit"><AssistantAvatar size={56} /></div>
                <h1 className="mt-5 text-2xl font-semibold leading-tight sm:text-[2rem]">
                  {user.displayName.trim() && (
                    <span className="brand-text mb-1 block" dir="auto">{t("chat.greeting", { name: user.displayName.trim().split(/\s+/)[0] })}</span>
                  )}
                  <span className={user.displayName.trim() ? "text-muted" : ""}>{t("chat.emptyTitle")}</span>
                </h1>
                <p className="mt-3 text-sm font-medium text-subtle"><bdi>{t("app.tagline")}</bdi></p>
                <div className="mx-auto mt-7 flex max-w-2xl flex-wrap justify-center gap-2 sm:mt-9" data-testid="prompt-chips">
                  {(["chat.s1", "chat.s2", "chat.s3", "chat.s4"] as const).map((k, i) => (
                    <button
                      key={k}
                      className={`bidi-plain max-w-full truncate rounded-full border border-line bg-elev px-3.5 py-2 text-sm text-muted transition hover:border-accent/40 hover:bg-soft hover:text-fg ${i >= 3 ? "max-sm:hidden" : ""}`}
                      dir="auto"
                      title={t(k)}
                      onClick={() => setPrefill(t(k))}
                    >
                      {t(k)}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="msg-list">
                {messages.map((m, i) => (
                  <MessageView
                    key={m.id}
                    msg={m}
                    conversationId={ephemeral ? null : activeId}
                    isLast={i === lastAssistantIdx}
                    busy={busy}
                    canSpeak={canSpeak}
                    speaking={speakingId === m.id}
                    onRegenerate={regenerate}
                    onRetry={regenerate}
                    onSpeak={() => onSpeak(m)}
                    onReport={() => setReportTarget(m.id)}
                    onSendFeedback={() => setFeedbackTarget({ category: "response", messageId: m.persisted ? m.id : null, conversationId: activeId })}
                    onFeedback={(rating) => void sendFeedback(m.id, rating)}
                    onNotify={setToast}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="mx-auto w-full max-w-3xl px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4" id="composer">
          {toast && (
            <div className="mb-2 flex justify-center" role="status">
              <span className="rounded-full bg-fg px-3 py-1.5 text-xs font-medium text-bg shadow">{toast}</span>
            </div>
          )}
          {banner && (
            <div className="mb-2 flex items-start gap-2">
              <div className="flex-1 whitespace-pre-line"><Alert>{banner}</Alert></div>
              <button className="icon-btn" onClick={() => setBanner(null)} aria-label={t("common.dismiss")}><Icon.X size={16} /></button>
            </div>
          )}
          {reasoning && model && !model.reasoning && <p className="mb-1 text-xs text-muted">{t("chat.reasoningUnsupported")}</p>}
          <Composer
            busy={busy}
            disabled={noModels || notFound}
            attachments={attachments}
            uploading={uploading}
            canAttach={boot.features.file_upload}
            canReason={Boolean(model?.reasoning)}
            showSearch={boot.features.web_search}
            searchReady={canSearch}
            showImage={boot.features.image_generation}
            imageReady={hasImageModel}
            canVoice={boot.features.voice}
            modelId={modelId}
            reasoning={reasoning}
            webSearch={webSearch && canSearch}
            imageMode={imageMode}
            onReasoning={setReasoning}
            onWebSearch={setWebSearch}
            onImageMode={(v) => {
              setImageMode(v);
              if (v && !hasImageModel) setBanner(t(user.role === "admin" ? "chat.imageSetupAdmin" : "errors.image_model_missing"));
            }}
            onFiles={(f) => void uploadFiles(f)}
            onRemoveAttachment={removeAttachment}
            onSend={send}
            onVoiceMode={() => {
              stopSpeaking();
              setSpeakingId(null);
              voice.start();
            }}
            voiceActive={voice.open}
            onStop={() => abortRef.current?.abort()}
            onError={(code) => setBanner(te(code === "mic_denied" && /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? "mic_denied_ios" : code))}
            prefill={prefill}
            enterToSend={prefs.enterToSend}
          />
          <p className="mt-2 text-center text-xs text-subtle">{t("chat.disclaimer")}</p>
        </div>
      </main>

      {voice.modal}
      <RenameDialog target={renameTarget} onClose={() => setRenameTarget(null)} onSave={(c, title) => { void updateConversation(c, { title }); setRenameTarget(null); }} />
      <Dialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title={t("common.delete")}>
        <p className="text-sm">{t("chat.deleteConfirm")}</p>
        <p className="mt-1 truncate text-sm text-muted" dir="auto">{deleteTarget?.title}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn" onClick={() => setDeleteTarget(null)}>{t("common.cancel")}</button>
          <button className="btn btn-danger" onClick={() => deleteTarget && void deleteConversation(deleteTarget)}>{t("common.delete")}</button>
        </div>
      </Dialog>
      <ReportDialog messageId={reportTarget} onClose={() => setReportTarget(null)} />
      {feedbackTarget && <FeedbackSheet key={feedbackTarget.key} target={feedbackTarget} onClose={closeFeedback} />}
      <SettingsSheet boot={boot} open={settingsPage !== null} initialPage={settingsPage ?? "root"} onClose={() => setSettingsPage(null)} />
    </div>
  );
}

function RenameDialog({ target, onClose, onSave }: { target: ConversationSummary | null; onClose: () => void; onSave: (c: ConversationSummary, title: string) => void }) {
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  useEffect(() => setTitle(target?.title ?? ""), [target]);
  return (
    <Dialog open={Boolean(target)} onClose={onClose} title={t("chat.renameTitle")}>
      <form onSubmit={(e) => { e.preventDefault(); if (target && title.trim()) onSave(target, title.trim()); }} className="space-y-4">
        <input className="input" dir="auto" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} aria-label={t("chat.renameTitle")} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>{t("common.cancel")}</button>
          <button className="btn btn-primary" disabled={!title.trim()}>{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}

function ReportDialog({ messageId, onClose }: { messageId: string | null; onClose: () => void }) {
  const { t, te } = useI18n();
  const [reason, setReason] = useState("harmful");
  const [details, setDetails] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    setState("idle");
    setDetails("");
    setError(null);
  }, [messageId]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    try {
      await api("/api/reports", { json: { messageId, reason, details } });
      setState("done");
    } catch (err) {
      setError(err);
      setState("idle");
    }
  };
  return (
    <Dialog open={Boolean(messageId)} onClose={onClose} title={t("chat.reportTitle")}>
      {state === "done" ? (
        <div className="space-y-4"><Alert kind="success">{t("chat.reportThanks")}</Alert><div className="flex justify-end"><button className="btn" onClick={onClose}>{t("common.close")}</button></div></div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error != null && <Alert>{te(error)}</Alert>}
          <Field label={t("chat.reportReason")}>
            <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
              {(["harmful", "inaccurate", "spam", "privacy", "other"] as const).map((r) => (
                <option key={r} value={r}>{t(`chat.reason.${r}`)}</option>
              ))}
            </select>
          </Field>
          <Field label={t("chat.reportDetails")}>
            <textarea className="input min-h-24" dir="auto" maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={onClose}>{t("common.cancel")}</button>
            <button className="btn btn-primary" disabled={state === "busy"}>{t("chat.reportSubmit")}</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
