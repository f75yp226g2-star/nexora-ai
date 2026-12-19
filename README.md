# NEXORA AI

**Think Beyond. Create Without Limits.**

A multilingual AI assistant platform: streaming chat with Claude, OpenAI, Gemini or any
OpenAI-compatible model; reasoning, web search with citations, document/data/image analysis,
image generation, voice input/output, memory, exports (Markdown, Word, JSON, PDF), 14 interface
languages with full RTL, and an admin dashboard for providers, users, usage, cost, moderation
and audit — built on Next.js, TypeScript and PostgreSQL with row-level security.

- **Put it online (simple, step by step):** [DEPLOY.md](DEPLOY.md)
- **Setup & deployment:** [SETUP.md](SETUP.md)
- **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Security:** [SECURITY.md](SECURITY.md)
- **Status:** [PROGRESS.md](PROGRESS.md) · [TODO.md](TODO.md)

```bash
npm ci && cp .env.example .env     # fill in DATABASE_URL, ENCRYPTION_KEY, ...
npm run db:migrate && npm run db:seed
npm run create-admin -- you@example.com
npm run dev
```

Put your Google Gemini key (free at https://aistudio.google.com/apikey) in `.env` as
`GEMINI_API_KEY=…`. Gemini 3.5 Flash-Lite is the default model. Or sign in as the admin and add any
provider's key under **Admin → AI providers**. `npm run gemini:check` verifies a real
conversation. Until a provider has a working key, the app says so instead of pretending a model
is connected.
