# NEXORA AI — Security

This document maps each security requirement to its implementation, and lists known limitations
honestly. Report vulnerabilities privately to the operator of your deployment.

## Requirement → implementation

| Requirement | Implementation | Where |
|---|---|---|
| Secure authentication | scrypt (N=2¹⁵, r=8, p=1, 16-byte salt) password hashes; random 256-bit session tokens, only their SHA-256 stored; httpOnly `__Host-` cookie, `Secure`, `SameSite=Lax`; constant-time comparisons; dummy hash on unknown emails to equalize timing; account lockout after repeated failures; sessions revoked on password change/reset, suspension and deletion; "sign out other devices" | `lib/server/crypto.ts`, `auth.ts`, `app/api/auth/*` |
| Email verification | single-use, hashed, expiring tokens; token placed in the URL **fragment** so it never reaches server logs/Referer; unverified users are blocked from the API | `lib/server/users.ts`, `app/verify-email` |
| Optional MFA | RFC 6238 TOTP (QR + manual secret), secret encrypted at rest, 10 hashed single-use recovery codes, rate-limited verification, password required to disable | `lib/server/totp.ts`, `app/api/account/mfa/*`, `app/api/auth/mfa` |
| Role-based permissions | roles `user`, `moderator`, `admin`; enforced in the route wrapper **and** in the database (RLS + `users_guard_privileged` trigger); admins cannot demote/suspend themselves | `lib/server/api.ts`, `db/migrations` |
| Database row-level security | every table has RLS; runtime role is not owner and cannot `BYPASSRLS`; per-transaction identity; private content owner-only (admins included); audit log append-only (UPDATE/DELETE revoked) | `db/migrations/001_init.sql`, `scripts/migrate.ts`, `tests/integration/db.test.ts` |
| Rate limiting | PostgreSQL fixed-window counters per IP / account / user for login, registration, password reset, MFA, verification, chat (admin-configurable per minute), uploads, images, exports, reports, client error reports | `lib/server/rate-limit.ts` |
| Input validation | zod schemas on every endpoint, 1 MB JSON cap, upload size caps (admin-configurable), UUID validation of path params | `lib/server/api.ts`, `app/api/**` |
| XSS | React escaping; Markdown rendered without raw HTML; strict CSP with per-request nonce + `strict-dynamic`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`; uploaded files served inertly (sandbox CSP, `nosniff`, attachment); the admin assistant icon accepts only SVG/PNG/WebP/JPEG ≤ 256 KB with magic-byte checks, rejects SVGs with scripts, event handlers, `javascript:`, external `href`s, `foreignObject` or entities, is shown only through `<img>`, and is served with `sandbox` CSP + `nosniff` | `proxy.ts`, `components/chat/markdown.tsx`, `app/api/files/[id]`, `lib/server/brand.ts` |
| CSRF | Origin + `Sec-Fetch-Site` check and double-submit token on every state-changing request; `SameSite` cookies | `lib/server/api.ts`, `proxy.ts` |
| SQL injection | parameterized queries only (`pg` placeholders); no string-built SQL with user input | `lib/server/**`, `app/api/**` |
| Prompt injection | untrusted content (documents, data files, search results) fenced in tagged blocks with closing tags neutralized; system prompt instructs the model to treat it as data and never follow its instructions; the model has no tools that act on the user's account, so injected text cannot trigger actions | `lib/server/ai/context.ts` |
| Secure uploads & scanning | content-based type detection (magic bytes, UTF-8 check), allowlist of types, filename sanitization, ClamAV `clamd` INSTREAM scanning (optional or mandatory via `REQUIRE_FILE_SCAN`), encrypted storage outside the web root | `lib/server/files.ts`, `app/api/files` |
| Encryption in transit | HTTPS required in production (HSTS preload header, `upgrade-insecure-requests`, `Secure` cookies); TLS to providers; use `sslmode=require` for the DB | `next.config.ts`, SETUP.md |
| Encryption at rest | AES-256-GCM (random IV, auth tag) for uploaded files, provider API keys and MFA secrets; database-level disk encryption is the hosting provider's responsibility. `ENCRYPTION_KEY` (32 bytes, base64 or hex) is validated at startup with a reason that never echoes the value | `lib/server/crypto.ts`, `lib/encryption-key.ts`, `instrumentation.ts` |
| No API keys in frontend | provider keys only in server env (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) or encrypted DB columns; the admin API returns only key **status** and last 4 characters; all provider calls are server-side; `server-only` imports make bundling server code into the client a build error | `lib/server/admin-providers.ts`, e2e check |
| Secrets in server env | `.env` (git-ignored), validated by `lib/server/env.ts` | `.env.example` |
| Data export & deletion | `GET /api/account/export` (all conversations, messages, memories, files metadata, usage) and `POST /api/account/delete` (password + email confirmation; cascades rows and deletes encrypted files); admins can delete users | `app/api/account/*` |
| Privacy policy & terms | `/privacy`, `/terms`, translated, linked at sign-up | `app/privacy`, `app/terms` |
| Abuse prevention & moderation | admin-defined blocked terms (Unicode-normalized), optional OpenAI moderation API screening, automatic reports, user "report response", moderator queue with resolve/dismiss and optional suspension, per-user daily token quotas | `lib/server/moderation.ts`, `app/admin/reports` |
| Client IP integrity | `scripts/ip-guard.cjs` stamps the TCP peer into `X-Forwarded-For`; only the configured number of trusted proxy hops is honoured | `scripts/ip-guard.cjs`, `lib/server/api.ts` |
| Auditability | audit log of sign-ins, security changes, admin actions (with IP); error events | `lib/server/log.ts`, Admin → Audit log |

## Voice Mode and profile pictures
- **Keys:** Realtime, TTS and transcription keys are server-only env vars. The browser gets
  `/api/voice/config` (mode, voice names), never a key. For Realtime, the server makes the
  provider call with the key and returns only the answer SDP.
- **Abuse limits:** `/api/voice/turn` 240/hour, `/api/voice/realtime` 20/hour per user, audio
  ≤ 10 MB / 60 s checked by magic bytes; both count toward the daily quota and run the normal
  chat moderation. They need the `voice` feature flag.
- **Prompt injection:** a spoken transcript is a normal user message; the voice rules only
  change the reply style.
- **Avatars:** PNG/JPEG/WebP by magic bytes only (SVG/HTML rejected), ≤ 512 KB, encrypted at
  rest, protected by RLS (`user_id = app_user_id()`), served to the owner only with
  `Content-Security-Policy: sandbox` and `nosniff`. Re-encoded in the browser (EXIF dropped).
  Guests cannot upload one (403). Rate limit 20 uploads/hour.

## Known limitations / accepted trade-offs

- **Account enumeration at registration**: registering an existing email returns `email_taken`
  (better UX). Login and password reset do not reveal whether an account exists. Registration
  is rate-limited per IP.
- **Quota checks are best-effort under concurrency**: the daily token quota is checked before a
  request; several parallel requests can overshoot it by at most one response each.
- **Prompt injection cannot be fully prevented** by any current technique. Fencing reduces it; the
  architecture limits impact because the model cannot perform actions.
- **Moderation fails open**: if the OpenAI moderation API is unreachable, messages are allowed
  (blocked terms still apply). Change in `lib/server/moderation.ts` if you need fail-closed.
- **Virus scanning requires ClamAV**: without `CLAMAV_HOST`, uploads are type-checked but not
  scanned; Admin → Overview shows "Not configured". Use `REQUIRE_FILE_SCAN=true` in production.
- **Admins configure provider base URLs** (including private addresses, so self-hosted models
  work). This is an intentional admin capability; restrict admin accounts accordingly.
- **Provider data handling**: prompts and files are sent to the configured AI providers under
  their terms; the privacy policy says so. Choose providers/regions that fit your obligations.
- **Rate limiting is per-instance-agnostic** (stored in PostgreSQL), so it works across replicas,
  but adds a write per limited request.
- **Without SMTP**, users cannot verify themselves; an admin must verify them (or disable
  verification).
- `style-src 'unsafe-inline'` is allowed for KaTeX math rendering; scripts remain nonce-only.

## Guests, feedback and upload errors
- Guest accounts are ordinary rows protected by the same RLS policies.
  - The `users_guard_privileged` trigger (migration 004) also stops users from changing
    `is_guest`.
  - Guests cannot set a password, enable MFA, or use password-based deletion.
  - Guest creation is rate-limited per IP.
- `message_feedback` has an owner-only RLS policy, plus read access for staff.
- In-app *Feedback / Report issue* (`feedback_reports`, migration 006):
  - RLS: a user can insert and read only their own rows; staff (moderator, admin) can read and
    change the status; only admins can delete. Rows go with the account (`ON DELETE CASCADE`)
    and are included in the data export.
  - `POST /api/feedback` is CSRF-protected, rate-limited (10 per hour per account) and
    validated with zod: fixed categories and tags, comment ≤ 4000 chars, diagnostics ≤ 10
    recent errors of ≤ 500 chars each, 16 KB cap in the database.
  - Diagnostics are optional (the user can switch them off before sending) and hold no message
    text. The server drops query strings from the route and replaces e-mail addresses and long
    token-like strings with placeholders. Message and conversation IDs are kept only when the
    sender can see them under RLS.
  - Recent console errors are kept only in page memory (last 10) and leave the browser only
    inside a report the user sends.
- Error responses never include stack traces or paths. Unexpected errors return a random `ref`,
  and the details stay in the server log / `error_events`.
- Generated and uploaded images are type-checked by magic bytes, never by the provider's or
  browser's declared type, and are served with `nosniff` and a sandboxing CSP.
