# NEXORA AI — Setup & Deployment

## Requirements

- Node.js ≥ 20.9 (tested on 22)
- PostgreSQL ≥ 14 (tested on 16)
- Optional: an SMTP account (email verification / password reset), ClamAV `clamd` (upload scanning)
- An AI provider key. **Google Gemini is the default** and has a free tier: get a key at
  <https://aistudio.google.com/apikey>. Anthropic, OpenAI, or any OpenAI-compatible server
  (Ollama, vLLM, OpenRouter…) also work.

## 1. Install

```bash
npm ci
cp .env.example .env
openssl rand -base64 32   # paste into ENCRYPTION_KEY
```

`ENCRYPTION_KEY` must be 32 random bytes as base64 (44 characters ending in `=`) or hex (64
characters). Quotes, whitespace, a `base64:`/`hex:` prefix and URL-safe base64 are cleaned up;
a passphrase of at least 32 characters is accepted with a warning (an AES key is derived with
HKDF-SHA256). Keys that worked before still decode to the same bytes. Anything else is rejected
with the reason (length, bytes, alphabet), never the value: at startup (`instrumentation.ts`,
and `scripts/check-encryption-key.ts` in the container, which falls back to the key stored in
the volume) and on upload, as "File storage is not properly configured" with a ref.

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

### Google Gemini (default provider)

Gemini runs through Google's official Gen AI SDK (`@google/genai`). After `npm run db:seed`,
**Gemini 3.5 Flash-Lite** (`models/gemini-3.5-flash-lite`) is the default chat model and
**Gemini 2.5 Flash-Lite** is also enabled. On an install seeded earlier with Gemini 2.5 Flash as
default, the next start (or `npm run db:seed`) moves the default to Gemini 3.5 Flash-Lite once
and switches Gemini 2.5 Flash off, unless an admin had already picked another default.
Google offers both on the Gemini API free tier.

**Where to put the key.** Use one of these places. A key entered in Admin wins over the
environment variable.

| Where you run it | What to do |
|---|---|
| Your computer | In `.env`: `GEMINI_API_KEY=your-key`, then restart `npm run dev` / `npm start` |
| Railway (see DEPLOY.md) | App service → **Variables** → **New variable** → name `GEMINI_API_KEY`, value: your key |
| Any Docker host | Pass `-e GEMINI_API_KEY=your-key` (or your host's secret/env settings) |
| In the app | **Admin → AI providers → Google Gemini → Replace API key** (stored encrypted with `ENCRYPTION_KEY`) |

The key stays on the server. It is never sent to browsers or put in frontend code, and the
admin screens only show whether a key is set and its last 4 characters. `GOOGLE_API_KEY` is
accepted as an older name; `GEMINI_API_KEY` wins if both are set.

**Check it works.**
- In the app: **Admin → AI providers → Google Gemini → Test connection**. This lists your
  models and sends one short real chat message to the default Gemini model. It shows
  "A test message to Gemini 3.5 Flash-Lite was answered" or the exact error.
- From a terminal: `npm run gemini:check`. It holds a real streamed, multi-turn conversation
  (English, Arabic, Hebrew, French, Spanish), checks that earlier turns are remembered, and
  exits non-zero on failure. It makes about 6 small requests.

**Free tier and limits.**
- NEXORA never switches a chat to another model or provider on its own. If Gemini fails, the
  chat shows the error, and the user or admin decides what to do.
- When the free-tier limit is reached (Google returns HTTP 429 `RESOURCE_EXHAUSTED`), users see
  a translated message:
  - *Daily limit reached:* "The AI provider's usage limit has been reached… the limit resets
    automatically."
  - *Per-minute limit:* "rate limited, try again shortly."
  - The admin error log records Google's retry delay.
- Whether a key is billed is decided in Google's console, not here. A key from a Google
  project **without billing** stays on the free tier. To keep it that way, don't link a
  billing account to that project. Free-tier models and limits change over time; see
  <https://ai.google.dev/gemini-api/docs/rate-limits>.
- To use another Gemini model: **Import models from provider**, enable it, and **Make default**.

### Other providers

Set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in the server environment, **or** sign in as admin →
**Admin → AI providers** → *Replace API key*. Keys entered in the UI are encrypted with
`ENCRYPTION_KEY` and never sent to browsers.

Then, per provider:

1. **Test connection** — a live call that lists the models your key can use, then sends one
   short chat message to the provider's default enabled model. If either fails, the exact
   provider error is shown (bad key, unreachable, rate limited, usage limit reached…).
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

### Assistant icon and branding

Assistant replies show a built-in SVG sparkle emblem in the theme colours. To use your own icon:
- **Admin → Platform settings → Assistant icon → Upload icon** (SVG, PNG, WebP or JPEG up to
  256 KB). It is stored in the database, so it survives redeploys. SVGs with scripts, event
  handlers, external links or embedded HTML are rejected, and the icon is served with a
  sandboxing CSP. **Use default** removes it.
- Or put a file at `public/assets/assistant-avatar.svg` (or `.png`, `.webp`, `.jpg`) before
  building. An admin upload takes priority over this file.

The system prompt tells the assistant that it is NEXORA AI, produced by Yazan Mohammad Abu Raad
(يزن محمد أبو رعد). This is in `BRAND` in `lib/server/ai/context.ts`.

### Image generation
Choose one image model in Admin → AI providers and enable it:
- **Google Gemini:** `gemini-2.5-flash-image` is seeded, switched off, because image output is
  billed. Imagen models (`imagen-…`) work too.
- **OpenAI:** `gpt-image-1` / `dall-e-3`, or an OpenAI-compatible server.

The first enabled image model is used. `/api/images` returns `image_model_missing`, or
`image_provider_unsupported`, when nothing suitable is enabled.

### Editions, guests and feedback
- **Editions:**
  - `lib/editions.ts` lists the editions (3.5, 4.5, 5, 6, 6.5); append an id to add one.
  - Admin → Settings → Editions maps each one to an enabled chat model (stored in
    `platform_settings.editions`).
  - Chat requests carry `edition`. With no explicit `modelId`, the server uses the edition's
    model, and otherwise the default.
- **Guests:**
  - "Continue as guest" (`POST /api/auth/guest`, 10 per hour per IP) creates a `users.is_guest`
    account with 50k tokens a day and no password.
  - `DELETE /api/auth/guest` removes it with all its data.
  - Idle guests are cleaned up after 7 days.
  - Toggle with `features.guest_access`.
- **Feedback:** `POST /api/messages/:id/feedback` with `{ rating: 1 | -1 | 0 }`, stored in
  `message_feedback` (owner-only RLS, staff can read).

### Voice input
The microphone button has explicit states (`idle`, `listening`, `processing`, `error`) and a
start lock, and every end path resets it. It uses:
1. **Web Speech API** (`SpeechRecognition` / `webkitSpeechRecognition`), only in secure contexts
   (`https://` or `localhost`).
2. **MediaRecorder fallback** where that is missing or unusable. This covers iOS with Siri &
   Dictation off, WebViews whose recognition never starts, and Firefox. The browser records
   WebM/Opus or MP4/AAC (Safari), at most 60 s. The recording is posted to
   `POST /api/transcribe`:
   - the server checks the audio by its bytes;
   - the limit is 10 MB, 40 requests per hour, and it counts toward the daily token quota.

Transcription order on the server:
1. `TRANSCRIPTION_API_URL` + `TRANSCRIPTION_API_KEY` (+ `TRANSCRIPTION_MODEL`, default
   `whisper-1`), when set.
2. Otherwise, the selected chat model's provider:
   - **Gemini:** the same model, with audio input;
   - **OpenAI / OpenAI-compatible:** `<base>/audio/transcriptions`.
3. Anthropic has no speech-to-text, so it returns `transcription_unavailable`, which the user
   sees translated.

Nothing else is tried. In particular, no paid model is switched in.

### Voice Mode
The wave button (shown when the composer is empty) opens a full-screen voice conversation.
Arabic or English is chosen in the modal; replies use short, spoken-style instructions (no
Markdown, URLs or emoji). There are two transports, both behind the same UI:

1. **Realtime (WebRTC, full duplex)** when `REALTIME_MODEL` and a key are set. The browser sends
   its WebRTC offer to `POST /api/voice/realtime`. The server adds the instructions, voice and
   key and posts it to `<REALTIME_API_URL>/realtime/calls`, then returns the answer SDP. The
   key never reaches the browser. The provider detects speech (server VAD) and handles
   interruptions; the client also mutes the remote audio the moment speech starts or Interrupt
   is tapped.
2. **Turn-by-turn** otherwise, or automatically if Realtime can't connect:
   - in the browser: `AudioContext` + `AnalyserNode` RMS voice detection (adaptive noise floor,
     about 120 ms onset and 750 ms silence) → `MediaRecorder` (MIME type picked at run time:
     WebM/Opus, MP4/AAC on Safari) → `POST /api/voice/turn`;
   - the server transcribes the audio (see above), runs a normal chat turn (same conversation,
     quota, moderation and history), and streams NDJSON back: `transcript`, chat events, and
     speech per sentence (`audio` from server TTS, or `say` for the device voice);
   - playback is scheduled on the same `AudioContext`. If the user starts talking (a louder,
     longer threshold while the assistant speaks, to ignore echo), playback is stopped and
     cleared at once and the new speech becomes the next turn.

**The assistant's voice** (turn mode), in this order:
1. `TTS_API_URL` (OpenAI-compatible `/audio/speech`), speaking sentence by sentence.
2. **Gemini, automatically**, when a Google provider (`GEMINI_API_KEY`) works. The server asks
   the key's model list (cached for an hour) for a Flash TTS model. It never picks a "Pro"
   one, which has no free tier. `GEMINI_TTS_MODEL` pins a model, and `off` disables this.
   Gemini reads the whole short reply in one request, because the free tier allows only a few
   speech requests per minute. If the quota or rate limit is hit, the modal says so and the
   device voice takes over for 10 minutes (1 minute for a rate limit). Nothing paid is
   switched in.
3. The device's `speechSynthesis`, picking its most natural voice for the language (Google,
   "Natural", "Enhanced", "Premium" or Siri voices first).

The modal's badge shows which is in use: "Live", "AI voice" or "Device voice". Users can pick
the voice (Gemini: Kore, Puck, Charon, …).

**No silent failures, no freezes.** While Gemini makes the speech the modal says "Preparing
voice…". A speech request gives up after 25 s; Gemini gets one retry when it answers without
audio or is briefly unavailable. Every failure is logged on the server (`source: "tts"`, with
the code, model and reason, e.g. `tts_no_audio: … returned no audio (OTHER)`) and shown in the
modal with its ref, then the device voice reads the reply. In the browser, a failed decode,
a suspended `AudioContext` (played through an unlocked `<audio>` element instead), stalled
playback or a device voice that is missing or never starts is reported in the console and in
Admin → Errors (`voice:<code>`), and shown to the user. Watchdogs end a stuck connection
(40 s), microphone prompt (20 s) or turn with no progress (45 s) with a clear error instead of
a frozen "Thinking…".

States are `idle | connecting | listening | thinking | speaking | error`. An error is shown for
1.8 s, then the session resumes listening (or goes idle if the microphone is gone). Closing the
modal, unmounting the chat or leaving the page stops the microphone tracks, timers, recorder,
peer connection and `AudioContext`. On iOS the `AudioContext` and speech synthesis are unlocked
inside the tap that opens Voice Mode. Other controls: Mute, push-to-talk (hold the button or
the space bar), Interrupt and End.

Limits: `/api/voice/turn` 240 turns/hour, 10 MB / 60 s per turn; `/api/voice/realtime` 20
sessions/hour. Both need the `voice` feature flag and count toward the daily quota.

Tests: `npm run test:e2e` covers turn mode with the device voice. `npm run test:e2e:voice`
covers Realtime over a real WebRTC connection (a second browser page plays the provider),
server speech, fallback and barge-in. Start the app for it with:
`REALTIME_MODEL=mock-realtime REALTIME_API_URL=http://127.0.0.1:4561/v1 REALTIME_API_KEY=voice-e2e-key TTS_API_URL=http://127.0.0.1:4561/v1/audio/speech TTS_API_KEY=voice-e2e-key`.

### Profile pictures
Users see the first letter of their registered name in a coloured circle (the colour is stable
per account). In **Settings → Account** they can upload a picture: the browser crops it to a
256 px square and re-encodes it to WebP or JPEG, which drops EXIF data such as location. The
server accepts PNG, JPEG or WebP only, by magic bytes, up to 512 KB. It stores the picture
encrypted (AES-256-GCM) in the `user_avatars` table (migration 005), so it needs no volume. It is
served only to its owner, with a sandbox CSP and `nosniff`. Guests keep a neutral guest
indicator and are told to sign in to set a picture. Deleting the account deletes the picture.

### User preferences

Each user's preferences are stored in `users.preferences` (migration `003_user_preferences.sql`;
`npm run db:migrate` applies it, and the Docker start script runs it automatically). They are set
in the Settings window (account menu → Settings) or on /settings:
- font size and message density;
- whether to stream responses;
- enter-to-send;
- response tone.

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
registration, chat streaming, uploads, export, RTL, isolation and account deletion. It also
starts a local server that speaks the Gemini API protocol (tests/e2e/mock-gemini.ts),
connects it as a *Google Gemini* provider, and checks the following through the official SDK
code path:
- streamed Arabic and Hebrew chat;
- that the full conversation history is sent;
- the free-tier usage-limit message;
- that nothing retries or switches model.

For a check against the real Gemini API, use `npm run gemini:check` (above). It deletes
the provider and the test user afterwards. The test server exists only in the test suite.
The admin account used must not have 2FA enabled.

Playwright needs a Chromium build: `npx playwright install chromium` if you don't have one.
