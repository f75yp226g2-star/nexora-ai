# VEXORA AI — Progress

Status as of 2026-12-20. See [TODO.md](TODO.md) for what remains and [SECURITY.md](SECURITY.md)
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
- Settings: general, appearance, chat, memory, security (password, MFA, sessions), data.
- Dark, light and system themes; responsive down to 360 px; keyboard accessible with a skip link.
- **14 fully translated locales**: en, ar, he, fa (RTL), fr, es, de, zh, ja, ko, tr, ru, pt, hi.
  Each has 479 keys. The server returns error codes, and the client translates them.
- **Modern chat UI** (2026-12-19):
  - The assistant avatar is now an SVG sparkle emblem in theme colours, animated while a reply is
    being written. The "N" box is gone everywhere, including the favicon and the PWA icons.
  - Admins can upload their own assistant icon (Admin → Platform settings → Assistant icon), or
    drop a file at `public/assets/assistant-avatar.svg` (or `.png`, `.webp`, `.jpg`). If neither
    exists, the built-in emblem is used. If a custom icon fails to load, the emblem is shown, never
    a letter box.
  - Centered reading column (max 48rem), comfortable mobile padding, and safe-area spacing at the
    bottom on phones.
  - Top bar: sidebar toggle (collapses the sidebar on desktop and opens a drawer on mobile), a
    new-chat button, a model-switcher pill, and the temporary-chat and export actions.
  - Composer: a rounded card with an auto-growing text box and compact tool icons (a tool shows
    its label while switched on). Send is a round button; while a reply streams it becomes a Stop
    button with a spinning ring.
  - Copy, read aloud, regenerate, download and report are all kept. On desktop they appear on
    hover, except under the latest reply, where they always show.
  - Right-to-left text: every paragraph, list item and message bubble takes its direction from
    its own text (`unicode-bidi: plaintext`). Mixed Arabic/Hebrew/English lines keep punctuation
    and quotes on the right side, and code and maths stay left-to-right. The English tagline and
    "Ctrl/⌘ + Enter" are isolated inside RTL text.
  - A **Settings window**, opened from the account menu, has three tabs:
    - Appearance: theme, font size, message density;
    - Chat: stream responses, enter-to-send, response tone, custom instructions;
    - Account & language: display name, language.
    "All settings" links to the full /settings page, which uses the same panels.
  - Preferences are stored per user (`users.preferences`, migration 003), validated with a
    strict schema, and applied on the server before the page loads, so there is no flash.
    - The response tone is added to the system prompt.
    - With streaming off, the reply appears once complete.
    - With enter-to-send off, Enter adds a new line and Ctrl/⌘ + Enter sends.
  - The system prompt states that NEXORA AI is produced by **Yazan Mohammad Abu Raad
    (يزن محمد أبو رعد)**. The assistant gives that credit when asked who made it, in Arabic script
    when it replies in Arabic.

### Chat workspace upgrade (composer, images, actions, welcome gate)
- **Composer:** one row on phones: a **+** menu (Attach files, Web search, Create image,
  Reasoning), the "Ask NEXORA AI…" input, a microphone for dictation, and one action button.
  The action button sends when there is text, stops while a reply streams, and starts **voice
  mode** when the input is empty (speak → message is sent → the reply is read aloud). Menu items
  that cannot be used right now stay visible but disabled, with the reason ("No image model
  enabled yet", "Not available for this model, or no search service is configured"). Active tools
  show as removable chips above the input. A synchronous guard stops double submits (Enter + tap,
  double tap) in both the composer and the chat state.
- **Voice input (Web Speech API):** each speech error has its own message: microphone blocked
  (with iPhone-specific steps), no microphone, no speech heard, network, unsupported language,
  unsupported browser.
- **Uploads, end to end:**
  - The browser checks type and size first. iPhone/HEIC photos and images over 5 MB are converted
    to JPEG and scaled down (longest side 2560 px) before upload.
  - The server reports what actually went wrong instead of "internal":
    - `upload_malformed` (body cut off);
    - `file_empty`;
    - `image_too_large`;
    - `heic_unsupported`;
    - `storage_misconfigured` (invalid `ENCRYPTION_KEY`);
    - `storage_unavailable` or `storage_full` (volume missing, read-only or full);
    - `file_missing` (storage reset after a redeploy without a volume);
    - `file_unreadable_storage` (encryption key changed).
  - Any remaining unexpected 500 carries a short **ref** id. The id is shown to the user and
    logged, so it can be found in the server logs.
  - Responses from the hosting edge that are not JSON map to clear codes: 502/503 →
    `server_unreachable`, 504/408 → `timeout`, 429 → `server_busy`, and a 200 that is not JSON →
    `bad_response`.
- **Real image generation:**
  - Google Gemini image models (`generateContent` with IMAGE output) and Imagen
    (`generateImages`), next to the existing OpenAI Images path.
  - The image is shown inline with **Download** and **Share** (system share sheet, or download
    as a fallback).
  - Safety blocks and replies without an image are reported as errors (`image_blocked`,
    `image_no_output`), never as a placeholder.
  - Clear "draw / generate an image of …" requests (en, ar, es, pt, fr, de, tr) go to the image
    model automatically when one is enabled.
  - *Gemini 2.5 Flash Image* is seeded **switched off**, because image output is billed by
    Google.
- **Message actions:** under each reply: copy, regenerate (last reply), 👍 / 👎 feedback, a
  share/export menu (share text, Markdown, DOCX) and a "more" menu (read aloud, report). Feedback
  is stored in `message_feedback`, with row-level security, one rating per reply, and only
  assistant replies can be rated.
- **Welcome gate at `/`:**
  - A dark glass screen with the emblem, the tagline and an edition selector.
  - Three ways in: **Sign in**, **Create account** and **Continue as guest**.
  - Visiting `/chat` while signed out leads here. Signed-in users go straight to the chat
    (`/?welcome=1` shows the gate with "Continue as …").
- **Guest sessions:**
  - A guest is a real server-side account (`users.is_guest`), so row-level security, quotas,
    export and deletion all apply.
  - Guests get 50k tokens a day, have no password, email or MFA, and are rate-limited per IP.
  - Guests are removed after 7 idle days.
  - **Exit guest mode** deletes the account with its chats and files.
  - The sidebar menu and Settings offer **Switch account** and **Sign out**, or, for guests,
    **Create account** and **Exit guest mode**.
- **Editions (3.5, 4.5, 5, 6, 6.5):**
  - The selector is on the gate and in the chat header.
  - The choice is saved in localStorage and in the URL (`?edition=`), and sent with every chat
    request. The server uses the edition's model when no explicit model is sent.
  - Admins map each edition to a real chat model in **Admin → Settings → Editions**.
  - Unmapped editions show a "default" badge and name the default model that actually answers.
  - Adding an edition is one entry in `lib/editions.ts`.
  - The seed maps 3.5 to Gemini 3.5 Flash-Lite.

### Header and drawer redesign (mobile-first, RTL)
- **Header:** one 56 px row in three zones:
  - start: sidebar toggle and new chat;
  - centre: one "NEXORA 6.5 ⌄" pill;
  - end: the temporary-chat icon, or export inside a conversation.
- **Model picker:** the pill opens a popover. It lists editions, each with what it really runs
  on, and the models, each with its provider. Provider names and the "default" badge are no
  longer in the bar, so nothing is truncated. Keyboard: arrows, Escape, and focus returns to
  the pill.
- **Guest notice:** the boxed banner above the greeting is gone. The notice is now a small note
  at the bottom of the drawer. The temporary-chat note is a single muted line.
- **Drawer:**
  - ChatGPT-style rows: New chat, a borderless search row and Archived.
  - History grouped by Today / Yesterday / Previous 7 days, as single-line 36 px rows. The ⋯
    menu shows on hover, and is always visible on the active chat.
  - Pinned to the bottom: an avatar + name row (guest: "Temporary session") that opens the
    account menu, plus a Settings gear.
  - The language and theme boxes moved out of the drawer; both are in Settings.
- **Checked:** Pixel 7 and iPhone SE × 14 locales:
  - the header is 48–56 px, with no truncated text or overlapping buttons;
  - there is no guest banner in the chat;
  - the drawer is on screen with no overflow and no select boxes.

### Microphone reliability
- **Bug fixed:** the button could stay red on "Listening…". The causes:
  - `onerror` did not reset the state;
  - iOS Safari often never fires `onend` after `stop()` or an error;
  - the state was set after `start()`, so a fast double tap could start twice.
- **State machine:** `components/chat/use-microphone.ts` uses explicit states (`idle` /
  `listening` / `processing` / `error`). The lock and every exit run through one `finish()`, which
  clears timers, handlers, media tracks, the audio context and uploads. On error the button turns
  red for 1.8 s, then returns to idle by itself.
  - **Watchdogs:** speech that never starts (12 s), a missing `onend`/`onstop` after stop
    (1.5 s / 3 s), a 60 s cap, and stopping when the page is hidden.
- **Fallback:** where Web Speech is missing or unusable, MediaRecorder records and
  `/api/transcribe` transcribes, using Gemini audio, OpenAI-style `/audio/transcriptions`, or
  `TRANSCRIPTION_API_URL`. Permission denied, no microphone, microphone in use, http://, empty
  recording and no speech-to-text service each give a clear, translated message (14 locales).
- **Tests:**
  - unit tests for support detection, error mapping and audio detection;
  - e2e with a fake microphone in Chromium, covering:
    - recorder → transcription;
    - the double-tap lock;
    - denied permission → red for 1.8 s → idle;
    - a speech engine without `onend`;
    - `no-speech` with no `onend`.

### Branding, replies and feedback (2026-12-20)
- The app is now called **VEXORA AI** everywhere users see it: page title, PWA manifest,
  offline page, welcome gate, composer placeholder (e.g. "اسأل VEXORA AI…"), editions
  ("VEXORA 3.5"), settings, e-mails, the assistant's system prompt, TOTP issuer and export
  file names. Internal identifiers (cookies, storage keys, env var names, the DB role) are
  unchanged, so existing sessions, preferences and deployments keep working.
- Assistant replies are flat and full width, ChatGPT style: no card, avatar or model label.
  The text is `dir="auto"`; the action bar (copy, regenerate, thumbs, share, more) follows the
  UI direction and stays on one row on 320 px phones. The model that answered is still shown,
  in the reply's "More" menu ("Answered by …") and in the header's model menu. Menus now keep
  themselves inside the viewport.
- *Feedback / Report issue* sheet (bottom sheet on phones, dialog on desktop), opened from the
  drawer and from each reply's "More" menu:
  - categories: bug report, UI/UX feedback, response quality, feature request;
  - details text with quick tags (RTL/LTR, Mobile Safari, Streaming);
  - diagnostics (route, conversation/message ID, viewport, user agent, locale, recent console
    errors) shown before sending, with a switch to leave them out;
  - saved through `POST /api/feedback`, confirmed with a reference; staff see the list in
    Admin → Feedback and can mark items resolved.
- New chat: browser-API steps in the reset (abort, speech, scroll, history) are isolated, so a
  failure is logged as `[new-chat] … failed` and the reset still completes.

### Admin dashboard
- Overview with stats and system health.
- Users: search, role, suspend, verify, token limit, delete.
- Providers: encrypted keys, connection test, model import, model CRUD, default model,
  server-side fallback for Claude.
- Usage and cost; platform settings (features, limits, moderation, search).
- Abuse reports queue and in-app feedback list (both also open to moderators); audit log;
  error log.

### Docs
README.md, SETUP.md, ARCHITECTURE.md, SECURITY.md, `.env.example`, this file and TODO.md.

## Test runs (latest: 2026-12-20)

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | pass |
| Unit + integration | `npm test` | **177/177 pass** (13 files) |
| — i18n | `tests/unit/i18n.test.ts` | all 14 locales: every key present and non-empty, placeholders match, no English stubs |
| — DB / RLS | `tests/integration/db.test.ts` | 11/11: isolation, no RLS bypass, privilege-escalation guard, append-only audit, rate limiter |
| — providers | `tests/unit/providers.test.ts` | wire format for Anthropic, OpenAI/compatible and Gemini, tested against local HTTP servers. Gemini goes through the official SDK: v1 streaming URL, key header, system instruction, Arabic and Hebrew history order and roles, safety refusal, and free-tier daily quota, per-minute limit and bad-key errors |
| Production build | `npx next build` | pass |
| End to end | `npm run test:e2e` against `npm start` | **23/23 pass** |
| Mobile layout | Playwright, 360 px, all 14 locales × `/`, `/login`, `/register`, `/privacy`; Pixel 7, all 14 locales × `/chat`, `/settings` | no horizontal overflow, correct `lang`/`dir`, no console errors |
| Mobile, replies + feedback | Playwright, iPhone 13, Pixel 7 and iPhone SE (320 px) × en/ar/he/ja, real chat against a test provider | title and placeholder say VEXORA AI; reply flat and full width; action bar on one row, inside the screen, 32 px buttons; "More" menu inside the viewport; feedback sheet fits, submits and confirms from the reply menu and the drawer; New chat button not covered and resets the chat; no console errors |
| Mobile, chat upgrade | Playwright, Pixel 7 and iPhone SE (375 px) × all 14 locales: welcome gate, guest chat, open + menu, open edition menu | no overflow, no clipped buttons, composer stays one row, RTL in ar/fa/he, no console errors |

The e2e suite drives a real browser through:
- the admin connecting a test OpenAI-compatible server;
- a Gemini-protocol test server connected as a *Google Gemini* provider:
  - "Test connection" sends a real chat request;
  - streamed Arabic and Hebrew replies, with the full history (user/model/user) sent;
  - after a reload, the history is still there;
  - a free-tier quota error shows the usage-limit message, with no retry and no switch to
    another model or provider;
  - the system prompt sent to Gemini names NEXORA AI and its creator, and replies show the SVG
    emblem;
- the Settings window:
  - font size and density apply and persist after a reload;
  - the response tone reaches the model;
  - with enter-to-send off, Enter adds a new line and Ctrl+Enter sends;
  - the streaming toggle is saved;
  - unknown preference keys are rejected;
- the assistant icon upload:
  - an SVG with a script is rejected;
  - a regular user cannot upload;
  - an uploaded icon is shown, and is served with a sandboxing CSP;
  - reset restores the emblem;
- image generation through a Gemini-protocol image model: real `generateContent` call with IMAGE
  output, inline image with download/share, `?download=1` served as an attachment, a safety
  block reported clearly, and "Draw …" detected without image mode;
- 👍 feedback saved and shown (user messages cannot be rated);
- a PNG screenshot (IMG_1374.png) uploading, an oversized image rejected in the browser with the
  file name and reason, and the server returning `image_too_large` / `heic_unsupported`;
- the welcome gate: `/chat` redirects there when signed out; edition 6 shows its fallback,
  edition 6.5 names its mapped model; "Continue as guest" lands in `/chat?edition=6.5` with that
  model selected; the server resolves the edition when no model is sent; guests cannot set a
  password; "Exit guest mode" deletes the session;
- registration and the verification gate;
- streamed chat, persistence, rename, search and export;
- a CSV upload being fenced, while an `.exe` is rejected;
- cross-account isolation;
- Arabic RTL;
- usage recording;
- data export and account deletion.

### Voice Mode and profile pictures
- **Voice Mode** (`components/chat/voice-mode.tsx`, `lib/client/voice-session.ts`): a
  full-screen modal with an orb and waveform driven by the real input/output level. It has an
  ar/en toggle, voice choice, Mute, push-to-talk, Interrupt and End.
  - Realtime over WebRTC (`/api/voice/realtime`, the server mints the session) when configured.
  - Otherwise, or after a failure, turn-by-turn: RMS VAD → `MediaRecorder` →
    `/api/voice/turn`, which does STT + chat + per-sentence TTS, streamed.
  - Barge-in stops and clears playback immediately.
  - Explicit state machine, a 1.8 s error reset, and full cleanup on close, unmount and
    pagehide.
  - The chat route's core moved to `lib/server/chat-turn.ts`, so voice turns share auth,
    quota, moderation and persistence with typed chat.
- **Profile pictures:** a coloured initial by default; upload, change or remove in Settings →
  Account (stored encrypted in Postgres, migration 005); guests keep the guest indicator.
- **Verified:**
  - unit tests (VAD, sentence splitting, WAV, avatar helpers): 164 total;
  - `npm run test:e2e`: 22 checks, now including avatar and turn-mode Voice Mode;
  - `npm run test:e2e:voice`: Realtime with a real WebRTC peer, fallback, server speech, and
    barge-in measured at about 300 ms;
  - mobile layout check (14 locales × 2 phones).
- **Not verified live:** no real Realtime, TTS or STT key was available; real providers'
  latency and voices were not tested.

### Upload key fix, voice freezes and silent speech failures
- **`ENCRYPTION_KEY`** (`lib/encryption-key.ts`): uploads failed with "Invalid encryption key"
  when the variable wasn't exactly hex64/base64-32. Parsing now keeps old keys identical,
  repairs copy/paste damage (quotes, whitespace, prefixes, URL-safe base64) and derives a key
  from a 32+ character passphrase. Startup logs say `ok (format)` or the exact reason; in the
  container an unusable value falls back to the volume key. Documented in DEPLOY.md,
  SETUP.md and .env.example.
- **Voice:** timeouts for TTS (25 s, one Gemini retry), connecting, the microphone prompt and
  stalled turns; playback through an unlocked `<audio>` element when the `AudioContext` is
  suspended; "Preparing voice…" status; every speech error logged on server and client and
  shown with a ref; device-voice problems (missing voice, never starts) reported too.
- **Verified:** unit 171 (incl. 5 key-format tests); e2e 22 checks, now with "Preparing voice",
  AI voice playing, a no-audio reply (retry + warning with ref) and the quota warning with ref;
  voice e2e 4 checks; mobile check; startup log for a bad key checked.
- **Not verified live:** no real Gemini key in the development environment.

### Mobile-app style header
- No title in the middle. At the start: a round frosted-glass menu button (☰) that opens the
  sidebar. At the end: a frosted pill with "New chat" and "•••". Start/end follow RTL, so in
  Arabic the menu button is on the right. Top padding uses `env(safe-area-inset-top)`.
- "•••" (`components/chat/chat-options.tsx`) holds the edition/model choice (NEXORA 3.5 …, as
  a second page with Back), the temporary-chat switch and the downloads for a saved chat.
- Glass: `.glass` / `.glass-icon` in `app/globals.css`, with light and dark tokens. The blur
  sits on a pseudo-element so the fixed-position menu isn't trapped inside the pill.
- Verified: e2e 22 checks (model picking, temporary switch on/off, Markdown download from the
  menu, empty header text); mobile check across 14 locales × 2 phones, with screenshots in Arabic
  and English.

### Drawer and settings in the mobile-app style; New chat fix
- **New chat "not responding" on phones:** loading a conversation could not be cancelled. On a
  slow network, tapping New chat while a chat was still loading let the late response pull the
  old chat back. A late image result could also move the URL back. A view token now drops any
  result from an older view. Image generation can be stopped. New chat resets everything
  (busy state, banner, draft, scroll). Header buttons are 44 px with `touch-action:
  manipulation`. No overlapping layer, `pointer-events` or RTL clipping was found, and the
  console showed no errors (checked on emulated iPhone and Pixel, Arabic and English).
- **Drawer** (`components/chat/sidebar.tsx`): full height (`100dvh`) with safe areas. Brand at
  the start, a round search button at the end. Shortcuts only for sections that exist: Images
  (when an image model is enabled), Customize, Archived, Admin. Divider, history with the
  current chat highlighted. Fixed footer: a blue "Chat" pill and a round account button with
  two initials that opens Settings. The guest notice moved into Settings.
- **Settings** (`components/settings/settings-sheet.tsx`): one full-screen sheet for the chat
  and `/settings`, replacing the old dialog. The header has ✕ / title / ⓘ. A profile card,
  then one grouped card: General, Personalization, Memory, Voice, Safety & wellbeing,
  Security & login, Storage, Data controls (and Admin). A separate card holds the red Sign out,
  or the guest actions. Voice writes what Voice Mode reads. Storage measures and really clears
  this device's data. Old `?tab=` links still work.
  Not added, because NEXORA has no such feature: Notifications, Remote control, Ads control,
  Scheduled, Library, Explore.
- **Verified:** e2e 22 checks (including New chat during a 1.5 s conversation load, drawer
  search, every settings row, Storage clear, the Voice page and guest exit from Settings); unit
  tests; mobile check (14 locales × 2 phones, drawer footer and settings sheet included);
  screenshots in Arabic, English, and desktop dark mode.

## Not verified live
No real AI provider, SMTP server, ClamAV daemon or search API key was available in the
development environment, so these were not exercised against the real services. See TODO.md.
That includes Gemini: the key could not be made available to the development environment. Once
`GEMINI_API_KEY` is set, run `npm run gemini:check`, or press "Test connection" in Admin. Either
one confirms a real conversation, and confirms that Gemini 3.5 Flash-Lite is available to your key.
