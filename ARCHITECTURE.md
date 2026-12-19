# NEXORA AI — Architecture

## Overview

```
Browser (React 19, Tailwind v4, PWA)
   │  same-origin fetch + CSRF token; NDJSON stream for chat
   ▼
Next.js 16 App Router (Node runtime)
   ├─ proxy.ts ............. per-request CSP nonce, CSRF cookie, locale negotiation
   ├─ app/**/page.tsx ...... server-rendered pages; guards redirect by session/role
   ├─ app/api/** ........... JSON API; every handler wrapped by route() (lib/server/api.ts)
   └─ lib/server/** ........ all privileged code (import "server-only")
         ├─ ai/ ............ provider adapters behind one ChatProvider interface
         ├─ db.ts .......... pg pool; each request = transaction with RLS identity
         └─ ...              auth, crypto, files, moderation, usage, settings, export
   │
   ├──► PostgreSQL (row-level security on every table)
   ├──► Encrypted file store (UPLOAD_DIR, AES-256-GCM)
   ├──► AI providers: Anthropic (official SDK), OpenAI / OpenAI-compatible, Google Gemini (official @google/genai SDK, default)
   ├──► Optional: Tavily/Brave search, SMTP, ClamAV, error webhook
```

## Request pipeline (`route()` in lib/server/api.ts)

1. **CSRF** for POST/PUT/PATCH/DELETE: `Origin` must equal `APP_URL`, `Sec-Fetch-Site`
   must be same-origin, and the `x-csrf-token` header must equal the `nexora_csrf` cookie.
2. **Session** from the httpOnly cookie; the token's SHA-256 is looked up in `sessions`.
   Levels: `none | optional | mfa_pending | user | staff | admin`, plus email-verified requirement.
3. **Validation** with zod (`body(req, schema)` caps JSON bodies at 1 MB).
4. **Errors** become `{ error: "<code>" }` with an HTTP status. The client translates the code
   (`errors.<code>` in each dictionary), so every error is localized. Unexpected errors are
   recorded in `error_events` (Admin → Errors), logged as JSON, and optionally sent to a webhook.

## Database & row-level security

- Migrations: `db/migrations/*.sql`, applied by `scripts/migrate.ts` as the owner role.
- The runtime role has only SELECT/INSERT/UPDATE/DELETE (no UPDATE/DELETE on `audit_logs`),
  is not the owner, and cannot bypass RLS — `migrate` refuses to finish otherwise.
- Each request runs in a transaction that sets `app.user_id`, `app.role`, `app.system`
  (transaction-local `set_config`). Policies use `app_user_id()`, `app_is_admin()` etc.
- Private content (conversations, messages, files, memories) is **owner-only**; administrators
  manage the platform but cannot read users' chats.
- `asSystem()` is used only for operations that have no user identity yet or cross users:
  sign-in, session lookup, rate limits, usage recording, automatic moderation reports.
- Triggers: `users_guard_privileged` (non-admins cannot change role/status/verification/limits),
  `enforce_conversation_owner` (a message/file can only be attached to its owner's conversation).

Main tables: `users, sessions, email_tokens, providers, models, conversations, messages, files,
memories, usage_events, rate_limits, abuse_reports, audit_logs, error_events, platform_settings`.

## AI layer (`lib/server/ai`)

```ts
interface ChatProvider {
  stream(req: ChatRequest): AsyncGenerator<StreamEvent>;   // text | reasoning | sources | usage | refusal
  listModels(p: ProviderConfig): Promise<{ id; name }[]>;   // used by "Test connection" / import
}
```

| Adapter | Transport | Notes |
|---|---|---|
| `anthropic.ts` | `@anthropic-ai/sdk` streaming | adaptive thinking (summarized when "Reasoning" is on, effort high/low), native `web_search` server tool with citations, `pause_turn` continuation, prompt caching of the system prompt, server-side refusal fallback per model option, refusal handling |
| `openai.ts` | fetch + SSE, Chat Completions | OpenAI and any compatible server (base URL); reasoning effort, image input, Images API, moderation API |
| `google.ts` | official `@google/genai` SDK, `generateContentStream` (Gemini API v1, SSE) | **default provider** (seeded: Gemini 3.5 Flash-Lite default, Gemini 2.5 Flash-Lite; free tier); key from `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) or the encrypted DB column; assistant→`model` roles, images as `inlineData`; thoughts, Google Search grounding sources, safety blocks → refusal; 429 `RESOURCE_EXHAUSTED` → `provider_quota_exceeded` (daily/free-tier) or `provider_rate_limited` (per-minute) |

- **Registry** (`registry.ts`): providers/models live in the DB. A model is offered to users only
  if it is enabled **and** its provider is enabled and has a usable key (stored, env, or a
  keyless OpenAI-compatible server). Keys resolve server-side at call time. The registry never
  falls back to a different model or provider when one fails; errors reach the user as codes.
- **Context** (`context.ts`): builds the system prompt (language rule, security rules, user
  instructions, memories, date), fences untrusted content (`<document>`, `<data_file>`,
  `<search_results>`) and neutralizes closing tags, fits history into the model's context window
  (drops oldest turns, truncates oversized documents, keeps the 4 most recent images) and
  reports what was trimmed to the user.
- **Search** (`search.ts`): native search when the model supports it; otherwise Tavily or Brave,
  results injected as fenced, numbered sources and returned to the UI as citations.

## Chat streaming protocol (`POST /api/chat`)

Response is `application/x-ndjson`, one JSON object per line:

```
{"t":"start","conversationId","userMessageId","assistantMessageId","title","model":{id,name}}
{"t":"notice","code":"truncated"|"history_trimmed"|"search_failed"|"search_not_configured",...}
{"t":"sources","sources":[{title,url}]}
{"t":"reasoning","text":"..."}      // summarized reasoning, if enabled
{"t":"text","text":"..."}
{"t":"done","status":"complete"|"stopped"|"refused","usage":{input,output}}
{"t":"error","code":"provider_auth"|...}
```

Order of work: quota & rate-limit checks → moderation (blocked terms, optional OpenAI moderation)
→ persist user message → optional web search → build context → stream from provider → persist
assistant message, record usage & estimated cost. Stopping (client abort) keeps the partial
answer with status `stopped`. Temporary chats and users with history saving off are never stored.

## Files

Upload → size limit → content sniffing (magic bytes / UTF-8 check; executables, archives, SVG,
HTML-as-active-content rejected) → ClamAV `INSTREAM` scan if configured → text extraction (PDF via
unpdf, DOCX via mammoth, CSV/TSV profiled with exact statistics) → AES-256-GCM encryption to disk.
Downloads are served with `nosniff` and a `default-src 'none'; sandbox` CSP; only images are
shown inline (for previews), everything else is `Content-Disposition: attachment`.

## Frontend

- `components/chat/*`: sidebar (history, search, pin/rename/archive/delete), message view
  (Markdown via react-markdown + GFM + KaTeX + highlight.js, **no raw HTML**), composer
  (attachments, voice input via Web Speech API, reasoning/web search/image toggles), exports.
- UI shell (Gemini/ChatGPT-style):
  - a top bar with a sidebar toggle (it collapses the sidebar on desktop; the choice is saved in
    localStorage), a new-chat button and a model-switcher pill (a native `<select>`, for
    accessibility);
  - a centered column at most 48rem wide;
  - a composer card with compact tool toggles and send/stop states.
- `components/brand-mark.tsx`:
  - The `Emblem` is an inline SVG sparkle in theme colours. It uses no `<defs>` ids, so hidden or
    repeated copies always render.
  - The `AssistantAvatar` uses `bootstrap.brand.assistantIcon` when it is set, and falls back to
    the emblem if the image fails to load.
  - The icon is resolved by `lib/server/brand.ts`, in this order: admin upload (stored in
    `platform_settings`), then `public/assets/assistant-avatar.*`, then the built-in emblem. The
    uploaded icon is served by `GET /api/brand/icon` with a sandboxing CSP.
- Preferences:
  - `lib/preferences.ts` holds the shared zod schema and its defaults; the data is stored in
    `users.preferences` (jsonb).
  - `components/preferences-provider.tsx` holds client state, sends `PATCH /api/account
    {preferences}`, and sets `data-font` / `data-density` on `<html>`. The layout sets the same
    attributes on the server.
  - `components/settings/panels.tsx` is shared by the Settings window
    (`components/settings/settings-dialog.tsx`) and /settings.
- Bidirectional text: `unicode-bidi: plaintext` on prose blocks and message bubbles; `<bdi>` and
  Unicode isolates around fixed Latin strings inside RTL text.
- `components/admin/*`: dashboard pages, all data from `/api/admin/*`.
- i18n: `lib/i18n/locales/*.ts`, 14 languages; non-English dictionaries are typed against English,
  so a missing key fails `tsc`, and a unit test checks placeholders and that nothing is left in English.
  `dir="rtl"` for Arabic, Hebrew, Persian; layout uses logical CSS properties (`ms-`, `ps-`, `start-`).
- Themes: system/dark/light via `data-theme` and CSS variables; font size via `data-font`, which
  scales the root rem; density via `data-density`, which sets the `--msg-gap` CSS variable.
- PWA: `public/manifest.webmanifest`, `public/sw.js` (caches only static assets; never API
  responses or pages with private data), offline page.
- PDF creation: `/print/[id]` renders a print stylesheet and opens the browser's Save as PDF,
  which supports every script and RTL. DOCX/Markdown/JSON exports are generated server-side.

## Admin

`/admin` (admin) and `/admin/reports` (moderators and admins): overview & system health, users
(role, suspend, verify, per-user daily token limit, delete), providers & models (keys, live
connection test, model import, enable/default/prices/capabilities), usage & cost (by day / model /
user), platform settings (feature switches, limits, moderation, search), abuse reports, audit log,
errors. Every admin action writes an audit log entry.

## Testing

- `tests/unit`: crypto, TOTP (RFC 6238 vector), i18n completeness, locale detection, file
  detection & CSV analysis, context building & injection fencing, moderation, CSRF & client IP,
  and wire-format tests of all three provider adapters against local HTTP servers.
- `tests/integration`: migrations and RLS isolation on a real PostgreSQL database.
- `tests/e2e/run.ts`: full browser journey against a running app with a local
  OpenAI-compatible test server.
