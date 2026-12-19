# NEXORA AI — TODO

What remains before a production launch, in rough priority order. Completed work is in
[PROGRESS.md](PROGRESS.md).

## Needs real credentials (verify before launch)
- [ ] **Live Gemini conversation.** Set `GEMINI_API_KEY`, then run `npm run gemini:check` (or
      Admin → AI providers → Google Gemini → Test connection). Confirm that Gemini 3.5 Flash-Lite is
      still on the free tier for your key.
- [ ] **Live provider calls.** Anthropic, OpenAI and Gemini are tested only for request and
      response wire format against local servers. Add real keys in Admin → AI providers, run
      "Test connection", then chat with each model: streaming, reasoning, web search citations,
      vision, document upload.
- [ ] **Image generation** against a real image model (OpenAI or Gemini).
- [ ] **External search** with a real `TAVILY_API_KEY` or `BRAVE_SEARCH_API_KEY`.
- [ ] **SMTP**: send the verification and password-reset emails through a real server. Without
      SMTP, an admin has to verify users by hand.
- [ ] **ClamAV**: scan uploads through a running `clamd` (send an EICAR test file), then set
      `REQUIRE_FILE_SCAN=true`.
- [ ] **OpenAI moderation API** screening with a real key.
- [ ] **Voice** input and read-aloud on real devices (they depend on browser Web Speech support).

## Before launch
- [ ] Have the privacy policy and terms (currently templates) reviewed by legal counsel, and add
      the operator's contact details.
- [ ] Have native speakers review the 13 non-English translations.
- [ ] Deploy behind HTTPS and set `TRUSTED_PROXY_HOPS` to match the proxy chain. Run with
      `npm start`, not `next dev` or `next start`, so the IP guard is active.
- [ ] Configure backups for PostgreSQL and the upload directory (see SETUP.md).
- [ ] Connect an external error-monitoring service if wanted. Errors are recorded in the database
      and shown in Admin → Errors today.

## Improvements
- [ ] Queue a message the user sends while attachments are still uploading (today sending waits
      until uploads finish).
- [ ] Optional fail-closed mode for provider moderation (today it fails open; see SECURITY.md).
- [ ] Make quota enforcement exact under concurrent requests (today it can overshoot by one
      response per parallel request).
- [ ] Automated accessibility audit (axe) in the e2e suite.
- [ ] Wire the e2e suite into CI (it needs PostgreSQL and a built app).
