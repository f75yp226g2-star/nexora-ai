# NEXORA AI — Progress

Status as of 2026-12-19. See [TODO.md](TODO.md) for what remains and [SECURITY.md](SECURITY.md)
for known security limitations.

## Done

### Platform
- Next.js 16 (App Router, Turbopack, `proxy.ts`), React 19, strict TypeScript, Tailwind v4.
- PostgreSQL schema with row-level security on every table. The runtime role is not the owner
  and cannot bypass RLS. Migrations are idempotent (`npm run db:migrate`), and a seed adds the
  provider rows with no keys (`npm run db:seed`).
- Standalone production build, started with `npm start`. That path preloads
  `scripts/ip-guard.cjs`, so clients cannot spoof `X-Forwarded-For`.
- PWA: manifest, icons (including maskable and Apple touch), a service worker that never caches
  `/api/`, and an offline page.

### Auth and security
- Registration, email verification, login, password reset, sessions with revocation.
- Optional TOTP MFA with recovery codes.
- Roles (user, moderator, admin) enforced both in routes and in the database.
- CSRF (double-submit token plus Origin and `Sec-Fetch-Site` checks), nonce CSP, rate limits,
  zod input validation.
- AES-256-GCM encryption at rest for files, provider keys and MFA secrets.
- Upload type detection and optional ClamAV scanning.
- Prompt-injection fencing, blocked terms and optional OpenAI moderation.
- Data export and account deletion; privacy policy and terms pages.

The full requirement-to-implementation table is in SECURITY.md.

### AI
- Provider modules for Anthropic (official SDK), OpenAI and OpenAI-compatible servers, and
  Google Gemini.
- **Google Gemini is the default provider** (2026-12-19):
  - Runs on Google's official Gen AI SDK (`@google/genai`), with streaming.
  - The seed adds Gemini 3.5 Flash-Lite (`models/gemini-3.5-flash-lite`, the default chat model)
    and Gemini 2.5 Flash-Lite. Installs seeded earlier with Gemini 2.5 Flash as default are
    moved to Gemini 3.5 Flash-Lite once, and Gemini 2.5 Flash is switched off. Both are
    free-tier models, priced at $0. The default switch is applied once, so later admin choices
    are kept.
  - The key comes from server-side `GEMINI_API_KEY`, or from an encrypted key entered in Admin.
  - Full conversation history is sent with correct roles, and images are supported.
  - Replies follow the user's language in all 14 locales, including Arabic and Hebrew.
  - Free-tier limits map to new, translated messages (`provider_quota_exceeded` for daily or
    quota limits, `provider_rate_limited` for per-minute limits).
  - No automatic switch to another model or provider.
  - "Test connection" now also sends one real chat message.
  - `npm run gemini:check` verifies a live conversation with a real key.
  - The previous provider architecture is unchanged; Anthropic, OpenAI and OpenAI-compatible
    providers still work alongside it.
- Streaming NDJSON chat with model switching, adaptive reasoning, native or Tavily/Brave web
  search with citations, vision, image generation, and document and CSV analysis.
- Memory and custom instructions under user control; temporary chats; history on or off.
- Context trimming with a visible notice; daily token quotas; usage and cost recorded per model.
- When no provider is configured, the UI says so and points admins to the provider settings.
  No responses are simulated.

### Frontend
- Chat with history, search, pin, rename, archive and delete; attachments with drag and drop;
  Markdown and code rendering; copy; Markdown, Word, JSON and print/PDF export.
- Voice input and read-aloud where the browser supports them.
- Settings: general, appearance, memory, security (password, MFA, sessions), data.
- Dark, light and system themes; responsive down to 360 px; keyboard accessible with a skip link.
- **14 fully translated locales**: en, ar, he, fa (RTL), fr, es, de, zh, ja, ko, tr, ru, pt, hi.
  Each has 445 keys. The server returns error codes, and the client translates them.

### Admin dashboard
- Overview with stats and system health.
- Users: search, role, suspend, verify, token limit, delete.
- Providers: encrypted keys, connection test, model import, model CRUD, default model,
  server-side fallback for Claude.
- Usage and cost; platform settings (features, limits, moderation, search).
- Abuse reports queue (also open to moderators); audit log; error log.

### Docs
README.md, SETUP.md, ARCHITECTURE.md, SECURITY.md, `.env.example`, this file and TODO.md.

## Test runs (latest: 2026-12-19)

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | pass |
| Unit + integration | `npm test` | **102/102 pass** (7 files) |
| — i18n | `tests/unit/i18n.test.ts` | all 14 locales: every key present and non-empty, placeholders match, no English stubs |
| — DB / RLS | `tests/integration/db.test.ts` | 11/11: isolation, no RLS bypass, privilege-escalation guard, append-only audit, rate limiter |
| — providers | `tests/unit/providers.test.ts` | wire format for Anthropic, OpenAI/compatible and Gemini, tested against local HTTP servers. Gemini goes through the official SDK: v1 streaming URL, key header, system instruction, Arabic and Hebrew history order and roles, safety refusal, and free-tier daily quota, per-minute limit and bad-key errors |
| Production build | `npx next build` | pass |
| End to end | `npm run test:e2e` against `npm start` | **13/13 pass** |
| Mobile layout | Playwright, 360 px, all 14 locales × `/`, `/login`, `/register`, `/privacy` | no horizontal overflow, correct `lang`/`dir`, no console errors |

The e2e suite drives a real browser through:
- the admin connecting a test OpenAI-compatible server;
- a Gemini-protocol test server connected as a *Google Gemini* provider:
  - "Test connection" sends a real chat request;
  - streamed Arabic and Hebrew replies, with the full history (user/model/user) sent;
  - after a reload, the history is still there;
  - a free-tier quota error shows the usage-limit message, with no retry and no switch to
    another model or provider;
- registration and the verification gate;
- streamed chat, persistence, rename, search and export;
- a CSV upload being fenced, while an `.exe` is rejected;
- cross-account isolation;
- Arabic RTL;
- usage recording;
- data export and account deletion.

## Not verified live
No real AI provider, SMTP server, ClamAV daemon or search API key was available in the
development environment, so these were not exercised against the real services. See TODO.md.
That includes Gemini: the key could not be made available to the development environment. Once
`GEMINI_API_KEY` is set, run `npm run gemini:check`, or press "Test connection" in Admin. Either
one confirms a real conversation, and confirms that Gemini 3.5 Flash-Lite is available to your key.
