# NEXORA AI — Setup & Deployment

## Requirements

- Node.js ≥ 20.9 (tested on 22)
- PostgreSQL ≥ 14 (tested on 16)
- Optional: an SMTP account (email verification / password reset), ClamAV `clamd` (upload scanning)
- At least one AI provider key: Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible server (Ollama, vLLM, OpenRouter…)

## 1. Install

```bash
npm ci
cp .env.example .env
openssl rand -base64 32   # paste into ENCRYPTION_KEY
```

## 2. Database roles (row-level security)

The app connects with a **runtime role that does not own the tables**, so PostgreSQL
row-level security is always enforced. A separate owner role runs migrations.

```sql
-- as a PostgreSQL superuser
CREATE ROLE nexora_owner LOGIN PASSWORD 'change-me-owner';
CREATE ROLE nexora_app   LOGIN PASSWORD 'change-me-app' NOSUPERUSER NOBYPASSRLS;
CREATE DATABASE nexora OWNER nexora_owner;
\c nexora
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid() on PostgreSQL < 13
```

Set in `.env`:

```
DATABASE_URL=postgres://nexora_app:change-me-app@host:5432/nexora
MIGRATION_DATABASE_URL=postgres://nexora_owner:change-me-owner@host:5432/nexora
APP_DB_ROLE=nexora_app
```

Use TLS to the database in production (`?sslmode=require` or your provider's equivalent).

## 3. Migrate, seed, create an administrator

```bash
npm run db:migrate          # applies db/migrations/*.sql, grants least privilege to APP_DB_ROLE,
                            # refuses to continue if APP_DB_ROLE can bypass RLS
npm run db:seed             # Anthropic / OpenAI / Google provider rows + Claude model catalogue (no keys)
npm run create-admin -- you@example.com     # prompts for a password (or NEXORA_ADMIN_PASSWORD=...)
```

There is deliberately no "first user becomes admin" rule. `create-admin` on an existing
account promotes it.

## 4. Connect AI providers

Either set `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_API_KEY` in the server
environment, **or** sign in as admin → **Admin → AI providers** → *Replace API key*.
Keys entered in the UI are encrypted with `ENCRYPTION_KEY` and never sent to browsers.

Then, per provider:

1. **Test connection** — a live call that lists the models your key can use. If it fails,
   the exact provider error is shown (bad key, unreachable, rate limited…).
2. **Import models from provider** (OpenAI / Google / OpenAI-compatible) — imported models
   start *disabled*; enable the ones you want and set prices (USD per million tokens) so the
   usage dashboard can estimate cost. Claude models are pre-seeded with current prices.
3. **Make default** on the model new chats should use.

Until a provider has a working key, its models are **not offered to users**, and the chat
screen says that an administrator must configure a provider. Nothing is simulated.

Self-hosted model (no key): add an *OpenAI-compatible* provider with base URL such as
`http://localhost:11434/v1` (Ollama).

Image generation uses an OpenAI model of type *Image generation* (e.g. add model
`gpt-image-1` with type "Image generation" on the OpenAI provider).

Web search: Claude and Gemini models with "Native web search" use their providers'
built-in search with citations. For other models set `TAVILY_API_KEY` or
`BRAVE_SEARCH_API_KEY`.

## 5. Run

Development:

```bash
npm run dev            # http://localhost:3000
```

Production:

```bash
npm run build
npm start              # = node -r scripts/ip-guard.cjs .next/standalone/server.js
```

`npm start` copies static assets next to the standalone server and preloads
`scripts/ip-guard.cjs`, which makes client IPs unspoofable for rate limiting and audit logs.
**Always start production through `npm start`** (or the same command) — not `next start`.

Environment in production:

- `NODE_ENV=production` (set by the standalone server), `APP_URL=https://your.domain`
- Serve over **HTTPS** only (the session cookie is `__Host-` + `Secure`; HSTS is sent).
- Behind a reverse proxy / load balancer, set `TRUSTED_PROXY_HOPS` to the number of proxies
  that append to `X-Forwarded-For` (usually `1`). Directly exposed: `0`.
- Set `PORT` / `HOSTNAME` for the standalone server as needed.
- `SMTP_URL` + `EMAIL_FROM` for verification and password-reset emails. Without SMTP,
  new users wait on the verification screen until an admin verifies them in Admin → Users
  (or set `REQUIRE_EMAIL_VERIFICATION=false`).
- `UPLOAD_DIR` must be persistent storage (files are AES-256-GCM encrypted on disk).
- ClamAV: run `clamd` and set `CLAMAV_HOST`; set `REQUIRE_FILE_SCAN=true` to refuse uploads
  when the scanner is down. Without it, uploads are type-checked by content but not virus-scanned
  (Admin → Overview shows this).
- `ERROR_WEBHOOK_URL`: optional webhook alerted on every server error. Errors are also
  stored and visible in Admin → Errors, and logged as JSON lines on stdout.
- Back up the database **and** `ENCRYPTION_KEY` (without the key, uploads, stored API keys
  and 2FA secrets cannot be decrypted).

Health check endpoint for load balancers: `GET /api/health` → `{"status":"ok"}` (checks the DB).

### Docker (example)

```dockerfile
FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/.next/standalone ./.next/standalone
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/db ./db
COPY --from=build /app/package.json ./
EXPOSE 3000
CMD ["sh", "scripts/start-standalone.sh"]
```

Run migrations as a separate release step (`npm run db:migrate` from a build image with dev dependencies).

## 6. Tests

```bash
npm run typecheck
npm test                 # unit + integration (needs PostgreSQL; uses database nexora_test)
npm run test:e2e         # browser end-to-end against a running app (see below)
```

Integration tests connect to `nexora_test` by default
(`TEST_DATABASE_URL`, `TEST_MIGRATION_DATABASE_URL` override). Create it like the main DB:
`CREATE DATABASE nexora_test OWNER nexora_owner;` — the tests migrate and **truncate** it.

End-to-end:

```bash
npm run dev   # or a production server
E2E_BASE_URL=http://localhost:3000 E2E_ADMIN_EMAIL=you@example.com E2E_ADMIN_PASSWORD=... npm run test:e2e
```

The e2e run starts a local OpenAI-compatible **test server** (tests/e2e/mock-openai.ts),
connects it as a provider through the admin API, and drives the browser through
registration, chat streaming, uploads, export, RTL, isolation and account deletion. It deletes
the provider and the test user afterwards. The test server exists only in the test suite.
The admin account used must not have 2FA enabled.

Playwright needs a Chromium build: `npx playwright install chromium` if you don't have one.
