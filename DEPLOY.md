# Put NEXORA AI online (step by step)

This guide uses **Railway** (railway.com). It builds the app from GitHub, runs the database
for you, and gives you an `https://…` address you can open on your phone. Everything is done
in the browser; you never use a terminal.

> **Cost:** Railway is a paid service. New accounts get trial credit, and after that it needs a
> plan. Check railway.com/pricing for current prices before you start.

You need:
- a GitHub account, with this project in a repository;
- a **Google Gemini API key** (free: <https://aistudio.google.com/apikey>). Gemini is the
  default AI. Anthropic or OpenAI keys also work. The key lets the assistant
  answer. You add it in step 3.

---

## 1. Create the project

1. Go to **railway.com** and sign in with **GitHub**.
2. Click **New Project** → **Deploy from GitHub repo**, and pick your NEXORA AI repository.
   (If it isn't listed, click the button that lets Railway access your repositories.)
3. Railway finds the `Dockerfile` and starts building. **The first build fails or keeps
   restarting. That is expected**, because the settings in step 3 are still missing.

## 2. Add the database

1. In the same project, click **+ Create** (or **New**) → **Database** → **PostgreSQL**.
2. Wait until it shows as running. Its name is usually **Postgres**.

## 3. Enter the settings (Variables)

Click your **app** box (not Postgres), open the **Variables** tab, and add these four:

| Name | Value |
|---|---|
| `MIGRATION_DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (type it exactly like this; it links the database) |
| `NEXORA_ADMIN_EMAIL` | your email address (this becomes the admin account) |
| `NEXORA_ADMIN_PASSWORD` | a password you choose: at least 10 characters, with letters and numbers |
| `GEMINI_API_KEY` | your Gemini API key from <https://aistudio.google.com/apikey> (it stays on the server; it is never shown in the website) |

If your database box has a different name than `Postgres`, use that name instead, e.g.
`${{MyDB.DATABASE_URL}}`.

## 4. Add storage (keeps your files and keys safe across updates)

1. On the app box, open the **⋮ / right-click menu** (or press `Ctrl/⌘ + K` and type "volume")
   and choose **Attach volume**.
2. Set the **mount path** to: `/app/storage`

> ⚠️ This volume holds the app's encryption key, uploaded files and settings. Without it, every
> update would create a new key, and stored AI keys and uploads would stop working. Don't
> delete it.

## 5. Get your web address

1. App box → **Settings** → **Networking** → **Generate Domain**. If it asks for a port,
   enter **3000**.
2. Copy the address it shows (something like `nexora-production-1234.up.railway.app`).
3. Go back to **Variables** and add one more:

| Name | Value |
|---|---|
| `APP_URL` | `https://` + the address you copied, e.g. `https://nexora-production-1234.up.railway.app` |

## 6. Deploy and open it

1. Railway redeploys on its own after you change variables. If it doesn't, click **Deploy**.
2. Wait until the deployment shows **Active / Success**. In **Deploy Logs**, the last lines
   should include `[start] starting server`.
3. Open your `https://…` address **on your phone** and sign in with the email and password from
   step 3.
4. Optional: in your phone's browser menu, choose **Add to Home Screen** to get an app icon.

## 7. Check the AI works

1. In the website, open **Admin** (top menu) → **AI providers**.
2. On **Google Gemini** (it says "Using server environment variable GEMINI_API_KEY"), click
   **Test connection**. You should see "Connected. … models available." and "A test message to
   Gemini 3.5 Flash-Lite was answered."
3. Go back to the chat and send a message, in any language. The answer streams in from Gemini.

Forgot the key in step 3? Add `GEMINI_API_KEY` under **Variables** now, or click **Replace API
key** on Google Gemini and paste it there. To use Anthropic or OpenAI as well, click **Replace
API key** on that provider.

Done. Every time you push changes to GitHub, Railway rebuilds and updates the site on its own.

---

## Good to know

- **Uploads fail ("file storage" or "ref …" message)?** Check, in this order:
  1. A **volume is attached at `/app/storage`** (step 4). Without it, every redeploy wipes
     uploads, and old files report "no longer stored on the server".
  2. **`ENCRYPTION_KEY`** — the simplest fix is to **delete the variable** in Railway → Variables.
     The app then creates a key once and keeps it in the volume (`/app/storage/.encryption-key`).
     If you set it yourself, it must be **32 random bytes**:
     - `openssl rand -base64 32` → 44 characters ending in `=`, or
     - `openssl rand -hex 32` → 64 characters `0-9a-f`.

     Quotes, spaces and a `base64:` prefix are tolerated; a passphrase of 32+ characters works
     too (a key is derived from it). At every start the Deploy Logs say either
     `[start] ENCRYPTION_KEY ok (base64)` or the exact problem, e.g. *"ENCRYPTION_KEY is
     unusable: it is 16 hex characters (8 bytes; 64 hex characters = 32 bytes are needed)"*.
     An unusable value is ignored and the volume key is used instead, so uploads keep working;
     fix or delete the variable to silence the error. Files uploaded under a *different* key
     can't be read again — re-upload them.
  3. If the message ends with **(ref XXXXXXXX)**, open **Deploy Logs**, search for that ref, and
     you'll see the exact server error. Admin → Errors lists it too.
  4. Images over 5 MB and iPhone HEIC photos are shrunk / converted in the browser before upload.
     Other files can be up to the size set in Admin → Platform settings ("Max upload size",
     20 MB by default).
- **Voice input on iPhone:** it needs Safari, with the microphone allowed for the site (Settings →
  Apps → Safari → Microphone) and Speech Recognition allowed (Settings → Privacy & Security).
  The site must be opened over `https://`.
- **Image generation** is off until you enable an image model. Go to Admin → AI providers → Google
  Gemini → Models → **Gemini 2.5 Flash Image** → enable. Image output is **billed by Google**, so
  your key's project needs billing. Without an image model, "Create image" explains that none is
  enabled.
- **Guests and editions:** "Continue as guest" can be turned off in Admin → Platform settings.
  Map editions (3.5 … 6.5) to models in Admin → Platform settings → Editions.
- **Other people signing up:** no email server is configured, so new users can't verify their
  email themselves. Verify them in **Admin → Users** ("Mark email verified"). To send real
  emails, add a variable `SMTP_URL` (from an email service such as Postmark, Resend or
  Mailgun) and `EMAIL_FROM`.
- **To stop new sign-ups:** Admin → Platform settings → turn off "Allow new registrations".
- **Changing the admin password later:** use Settings → Security inside the website. Changing
  `NEXORA_ADMIN_PASSWORD` afterwards has no effect, because the admin already exists.
- **If the site shows an error:** open the app box → **Deploy Logs**. Lines starting with
  `[start]` show each startup step. Missing variables are named there.
- **Free Gemini limits:** the free tier has a daily and a per-minute limit. When a limit is
  reached, the chat says so clearly, and it works again after the limit resets. NEXORA never
  switches to a paid model by itself. A key stays free as long as its Google project has no
  billing account.
- **Voice input:** Chrome, Edge and most Android browsers use the browser's own speech
  recognition. Where that isn't available (some iPhone Safari versions, apps' built-in browsers,
  Firefox), the microphone records audio and the server transcribes it. With Gemini as your
  model, nothing needs to be set: the same `GEMINI_API_KEY` is used. To use a dedicated
  speech-to-text service instead, set `TRANSCRIPTION_API_URL` (a full OpenAI-compatible
  `/audio/transcriptions` URL), `TRANSCRIPTION_API_KEY` and optionally `TRANSCRIPTION_MODEL`.
  The microphone needs `https://` (Railway domains already are).
- **Voice Mode (wave button):** the assistant speaks with an AI voice from your existing
  `GEMINI_API_KEY`; nothing else needs to be set. It uses a free Gemini Flash speech model. If
  the free quota runs out, the phone's own voice is used until it resets. To use OpenAI's voices
  instead, add `TTS_API_URL=https://api.openai.com/v1/audio/speech` + `TTS_API_KEY`; set
  `GEMINI_TTS_MODEL=off` to always use the device voice. For full-duplex Realtime, add
  `REALTIME_MODEL` (e.g. `gpt-realtime`) + `REALTIME_API_KEY` (or `OPENAI_API_KEY`). These are
  paid OpenAI features, so set them only if you want that. Railway notes:
  - Railway has no serverless time limit; a voice turn is one streamed HTTP response (usually
    a few seconds). Keep the service's request timeout above 60 s if you put a proxy in front.
  - Realtime audio goes directly between the browser and the provider over WebRTC. Railway
    only carries the short offer/answer exchange, so it adds no bandwidth or CPU per minute
    of conversation.
  - Memory: a turn buffers at most 10 MB of audio plus the reply's speech, freed when the turn
    ends. 512 MB of RAM is enough for small teams; raise it for many concurrent voice users.
  - Profile pictures are stored in PostgreSQL (migration 005 runs automatically at start), so
    they survive redeploys without a volume.
- **Optional extras:** `TAVILY_API_KEY` or `BRAVE_SEARCH_API_KEY` for web search with sources;
  `CLAMAV_HOST` for virus scanning of uploads. See SETUP.md.
- **Another host?** The `Dockerfile` works on any Docker host (Render, Fly.io, a VPS). Give it a
  PostgreSQL connection string in `MIGRATION_DATABASE_URL`, the same variables as above,
  persistent storage mounted at `/app/storage`, and port 3000.
