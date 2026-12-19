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
| Unit + integration | `npm test` | **96/96 pass** (7 files) |
| — i18n | `tests/unit/i18n.test.ts` | all 14 locales: every key present and non-empty, placeholders match, no English stubs |
| — DB / RLS | `tests/integration/db.test.ts` | 11/11: isolation, no RLS bypass, privilege-escalation guard, append-only audit, rate limiter |
| — providers | `tests/unit/providers.test.ts` | wire format for Anthropic, OpenAI/compatible and Gemini, tested against local HTTP servers |
| Production build | `npx next build` | pass |
| End to end | `npm run test:e2e` against `npm start` | **11/11 pass** |
| Mobile layout | Playwright, 360 px, all 14 locales × `/`, `/login`, `/register`, `/privacy` | no horizontal overflow, correct `lang`/`dir`, no console errors |

The e2e suite drives a real browser through:
- the admin connecting a test OpenAI-compatible server;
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
