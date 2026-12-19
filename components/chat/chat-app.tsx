"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n-provider";
import { Icon, Logo } from "../icons";
import { BrandContext, Emblem } from "../brand-mark";
import { PreferencesProvider, usePreferences } from "../preferences-provider";
import { SettingsDialog } from "../settings/settings-dialog";
import { Alert, Dialog, Field, Menu, Spinner } from "../ui";
import { Sidebar } from "./sidebar";
import { MessageView } from "./message-view";
import { Composer } from "./composer";
import { api, ApiError, ndjson, rawApi } from "@/lib/client/api";
import { speak, stopSpeaking, synthesisSupported } from "@/lib/client/speech";
import { detectScriptLocale, LOCALE_BCP47 } from "@/lib/i18n/config";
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
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  const [uploading, setUploading] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [canSpeak, setCanSpeak] = useState(false);
  const [prefill, setPrefill] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<ConversationSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ConversationSummary | null>(null);
  const [reportTarget, setReportTarget] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const model = chatModels.find((m) => m.id === modelId) ?? null;
  const ephemeral = temporary || !user.saveHistory;

  useEffect(() => setCanSpeak(boot.features.voice && synthesisSupported()), [boot.features.voice]);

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
      if (push) history.pushState(null, "", `/chat/${id}`);
      try {
        const r = await api<{ conversation: { model_id: string | null }; messages: ServerMessage[]; files: FileMeta[] }>(`/api/conversations/${id}`);
        const files = new Map(r.files.map((f) => [f.id, f]));
        setMessages(
          r.messages.map((m) => ({
            id: m.id, role: m.role, content: m.content, reasoning: m.reasoning, sources: m.sources ?? [], modelLabel: m.model_label,
            status: m.status, errorCode: m.error_code, persisted: true,
            attachments: m.attachments.map((a) => files.get(a)).filter((f): f is FileMeta => Boolean(f)),
          })),
        );
        if (r.conversation.model_id && chatModels.some((m) => m.id === r.conversation.model_id)) setModelId(r.conversation.model_id);
        stickToBottom.current = true;
      } catch (e) {
        if (e instanceof ApiError && (e.status === 404 || e.code === "validation")) setNotFound(true);
        else setBanner(te(e));
        setMessages([]);
      } finally {
        setLoadingConv(false);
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
    abortRef.current?.abort();
    stopSpeaking();
    setSpeakingId(null);
    setActiveId(null);
    setMessages([]);
    setNotFound(false);
    setAttachments([]);
    setImageMode(false);
    setSidebarOpen(false);
    if (push) history.pushState(null, "", "/chat");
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
  const uploadFiles = async (files: File[]) => {
    const room = boot.limits.maxFilesPerMessage - attachments.length - uploading.length;
    if (files.length > room) setBanner(t("errors.too_many_files"));
    for (const file of files.slice(0, Math.max(0, room))) {
      if (file.size > boot.limits.maxUploadMb * 1024 * 1024) {
        setBanner(t("errors.file_too_large", { maxMb: boot.limits.maxUploadMb }));
        continue;
      }
      setUploading((u) => [...u, file.name]);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const r = await api<{ file: FileMeta }>("/api/files", { body: fd });
        if ((r.file.kind === "image") && model && !model.vision) setBanner(t("chat.imagesUnsupported"));
        setAttachments((a) => [...a, r.file]);
      } catch (e) {
        setBanner(`${file.name}: ${te(e)}`);
      } finally {
        setUploading((u) => u.filter((n) => n !== file.name));
      }
    }
  };

  const removeAttachment = (id: string) => {
    setAttachments((a) => a.filter((f) => f.id !== id));
    api(`/api/files/${id}`, { method: "DELETE" }).catch(() => {});
  };

  // ---- Chat streaming ----
  const patchMsg = (id: string, fn: (m: ChatMsg) => ChatMsg) => setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));

  const streamChat = async (opts: { text: string; files: FileMeta[]; regenerate?: boolean; historyBase?: ChatMsg[] }) => {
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
    let assistantId = assistantTmp;
    // With "Stream responses" off, text is collected and shown once the reply is complete.
    const live = prefs.streamResponses;
    let held = "";
    let heldReasoning = "";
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
          reasoning: reasoning && Boolean(model?.reasoning),
          webSearch,
          temporary: ephemeral,
          regenerate: Boolean(opts.regenerate) && !ephemeral,
          history: ephemeral ? base.filter((m) => m.content && m.status !== "error").map((m) => ({ role: m.role, content: m.content })) : [],
        },
        signal: ac.signal,
      });
      for await (const ev of ndjson<StreamEvent>(res)) {
        if (ev.t === "start") {
          if (ev.assistantMessageId) {
            const realId = ev.assistantMessageId;
            setMessages((ms) => ms.map((m) => (m.id === assistantTmp ? { ...m, id: realId } : userMsg && m.id === userMsg.id && ev.userMessageId ? { ...m, id: ev.userMessageId, persisted: true } : m)));
            assistantId = realId;
          }
          if (ev.conversationId && !activeId) {
            setActiveId(ev.conversationId);
            history.replaceState(null, "", `/chat/${ev.conversationId}`);
            const summary: ConversationSummary = { id: ev.conversationId, title: ev.title ?? "", archived: false, pinned: false, updated_at: new Date().toISOString() };
            setConversations((cs) => [summary, ...cs.filter((c) => c.id !== summary.id)]);
          }
        } else if (ev.t === "text") {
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
        }
      }
      if (!ephemeral) setConversations((cs) => cs.map((c) => (c.id === activeId ? { ...c, updated_at: new Date().toISOString() } : c)));
    } catch (e) {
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
      abortRef.current = null;
      setBusy(false);
    }
  };

  const generateImage = async (prompt: string) => {
    setBanner(null);
    setBusy(true);
    const userMsg: ChatMsg = { id: tempId(), role: "user", content: prompt, attachments: [], sources: [], status: "complete", persisted: false };
    const pending: ChatMsg = { id: tempId(), role: "assistant", content: "", attachments: [], sources: [], status: "streaming", persisted: false, notices: [] };
    setMessages((ms) => [...ms, userMsg, pending]);
    try {
      const r = await api<{ conversationId: string | null; title?: string; userMessageId: string | null; assistantMessageId: string | null; caption: string; file: FileMeta }>(
        "/api/images",
        { json: { prompt, conversationId: ephemeral ? undefined : activeId ?? undefined, temporary: ephemeral } },
      );
      setMessages((ms) =>
        ms.map((m) =>
          m.id === pending.id
            ? { ...m, id: r.assistantMessageId ?? m.id, content: r.caption, attachments: [r.file], status: "complete", persisted: Boolean(r.assistantMessageId) }
            : m.id === userMsg.id
              ? { ...m, id: r.userMessageId ?? m.id, persisted: Boolean(r.userMessageId) }
              : m,
        ),
      );
      if (r.conversationId && !activeId) {
        setActiveId(r.conversationId);
        history.replaceState(null, "", `/chat/${r.conversationId}`);
        setConversations((cs) => [{ id: r.conversationId!, title: r.title ?? prompt.slice(0, 60), archived: false, pinned: false, updated_at: new Date().toISOString() }, ...cs]);
      }
    } catch (e) {
      setMessages((ms) => ms.filter((m) => m.id !== pending.id && m.id !== userMsg.id));
      setPrefill(prompt);
      setBanner(te(e));
    } finally {
      setBusy(false);
    }
  };

  const send = (text: string) => {
    if (imageMode) return void generateImage(text);
    const files = attachments;
    setAttachments([]);
    setPrefill(null);
    void streamChat({ text, files });
  };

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

  const signOut = async () => {
    await api("/api/auth/logout", { json: {} }).catch(() => {});
    window.location.assign("/login");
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
          onSignOut={signOut}
          onClose={() => setSidebarOpen(false)}
          onCollapse={toggleSidebar}
          onOpenSettings={() => { setSidebarOpen(false); setSettingsOpen(true); }}
        />
      </div>

      <main className="flex min-w-0 flex-1 flex-col" id="main">
        <header className="no-print flex h-14 shrink-0 items-center gap-1 px-2 sm:px-3">
          <button className={`icon-btn ${collapsed ? "" : "md:hidden"}`} onClick={toggleSidebar} aria-label={t("nav.toggleSidebar")} title={t("nav.toggleSidebar")}>
            <Icon.SidebarToggle />
          </button>
          <button className={`icon-btn ${collapsed ? "" : "md:hidden"}`} onClick={() => newChat()} aria-label={t("nav.newChat")} title={t("nav.newChat")}>
            <Icon.NewChat />
          </button>
          {!noModels && (
            <select
              className="model-pill text-[0.95rem]"
              aria-label={t("chat.model")}
              value={modelId ?? ""}
              onChange={(e) => setModelId(e.target.value)}
              disabled={busy}
            >
              {chatModels.map((m) => (
                <option key={m.id} value={m.id}>{m.name} · {m.provider}</option>
              ))}
            </select>
          )}
          <div className="flex-1" />
          {!activeId && user.saveHistory && (
            <button className="icon-btn !w-auto gap-1.5 px-2 text-xs" aria-pressed={temporary} onClick={() => setTemporary((v) => !v)} title={t("chat.temporaryHelp")}>
              <Icon.Ghost size={16} /> <span className="hidden sm:inline">{t("chat.temporary")}</span>
            </button>
          )}
          {activeId && !ephemeral && messages.length > 0 && (
            <Menu
              label={t("common.export")}
              trigger={<Icon.Download />}
              items={[
                { label: t("chat.exportMd"), onSelect: () => (window.location.href = `/api/conversations/${activeId}/export?format=md`) },
                { label: t("chat.exportDocx"), onSelect: () => (window.location.href = `/api/conversations/${activeId}/export?format=docx`) },
                { label: t("chat.exportJson"), onSelect: () => (window.location.href = `/api/conversations/${activeId}/export?format=json`) },
                { label: t("chat.print"), onSelect: () => window.open(`/print/${activeId}`, "_blank") },
              ]}
            />
          )}
        </header>

        <div ref={scrollRef} onScroll={onScroll} className="scrollbar-thin flex-1 overflow-y-auto" aria-live="polite" aria-busy={busy}>
          <div className="mx-auto w-full max-w-3xl px-4 pb-8 pt-4 sm:px-6">
            {ephemeral && !activeId && (
              <div className="mb-4"><Alert kind="info">{user.saveHistory ? t("chat.temporaryHelp") : t("chat.historyOff")}</Alert></div>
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
                <div className="mx-auto w-fit"><Emblem size={56} /></div>
                <h1 className="mt-5 text-2xl font-semibold leading-tight sm:text-[2rem]">
                  {user.displayName.trim() && (
                    <span className="brand-text mb-1 block" dir="auto">{t("chat.greeting", { name: user.displayName.trim().split(/\s+/)[0] })}</span>
                  )}
                  <span className={user.displayName.trim() ? "text-muted" : ""}>{t("chat.emptyTitle")}</span>
                </h1>
                <p className="mt-3 text-sm font-medium text-subtle"><bdi>{t("app.tagline")}</bdi></p>
                <div className="mx-auto mt-8 grid max-w-2xl gap-2.5 sm:mt-10 sm:grid-cols-2">
                  {(["chat.s1", "chat.s2", "chat.s3", "chat.s4"] as const).map((k, i) => (
                    <button key={k} className={`bidi-plain rounded-2xl border border-line bg-elev px-4 py-3.5 text-start text-sm text-muted transition hover:border-accent/40 hover:bg-soft hover:text-fg ${i >= 2 ? "max-sm:hidden" : ""}`} dir="auto" onClick={() => setPrefill(t(k))}>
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
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="mx-auto w-full max-w-3xl px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4" id="composer">
          {banner && (
            <div className="mb-2 flex items-start gap-2">
              <div className="flex-1"><Alert>{banner}</Alert></div>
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
            canSearch={canSearch}
            canImage={boot.features.image_generation && hasImageModel}
            canVoice={boot.features.voice}
            reasoning={reasoning}
            webSearch={webSearch}
            imageMode={imageMode}
            onReasoning={setReasoning}
            onWebSearch={setWebSearch}
            onImageMode={setImageMode}
            onFiles={(f) => void uploadFiles(f)}
            onRemoveAttachment={removeAttachment}
            onSend={send}
            onStop={() => abortRef.current?.abort()}
            onError={(code) => setBanner(te(code))}
            prefill={prefill}
            enterToSend={prefs.enterToSend}
          />
          <p className="mt-2 text-center text-xs text-subtle">{t("chat.disclaimer")}</p>
        </div>
      </main>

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
      <SettingsDialog boot={boot} open={settingsOpen} onClose={() => setSettingsOpen(false)} />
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
