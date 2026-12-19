-- NEXORA AI — initial schema
-- Runs as the schema-owner role. The application connects as a separate,
-- non-owner role (APP_DB_ROLE) so that row-level security is always enforced.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Request context helpers. The app sets these per transaction with
-- set_config(..., true) (transaction-local). They default to "no access".
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_role() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('app.role', true), ''), 'anonymous')
$$;

CREATE OR REPLACE FUNCTION app_is_system() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.system', true) = 'on'
$$;

CREATE OR REPLACE FUNCTION app_is_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT app_role() = 'admin'
$$;

CREATE OR REPLACE FUNCTION app_is_staff() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT app_role() IN ('admin', 'moderator')
$$;

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  password_hash      text NOT NULL,
  display_name       text NOT NULL DEFAULT '' CHECK (length(display_name) <= 80),
  role               text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'moderator', 'admin')),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  email_verified_at  timestamptz,
  mfa_enabled        boolean NOT NULL DEFAULT false,
  mfa_secret_enc     text,
  mfa_recovery_hashes text[] NOT NULL DEFAULT '{}',
  locale             text NOT NULL DEFAULT 'en',
  theme              text NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'dark', 'light')),
  memory_enabled     boolean NOT NULL DEFAULT true,
  save_history       boolean NOT NULL DEFAULT true,
  custom_instructions text NOT NULL DEFAULT '' CHECK (length(custom_instructions) <= 4000),
  default_model_id   uuid,
  daily_token_limit  integer CHECK (daily_token_limit IS NULL OR daily_token_limit >= 0),
  failed_logins      integer NOT NULL DEFAULT 0,
  locked_until       timestamptz,
  last_login_at      timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Users may not change their own role, status, verification or limits.
CREATE OR REPLACE FUNCTION users_guard_privileged() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (app_is_system() OR app_is_admin()) THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.email_verified_at IS DISTINCT FROM OLD.email_verified_at
       OR NEW.daily_token_limit IS DISTINCT FROM OLD.daily_token_limit
       OR NEW.failed_logins IS DISTINCT FROM OLD.failed_logins
       OR NEW.locked_until IS DISTINCT FROM OLD.locked_until
       OR NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_guard BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION users_guard_privileged();

-- ---------------------------------------------------------------------------
-- Sessions and one-time email tokens (system access only)
-- ---------------------------------------------------------------------------
CREATE TABLE sessions (
  id            text PRIMARY KEY,               -- sha256 of the cookie token
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mfa_pending   boolean NOT NULL DEFAULT false,
  ip            text,
  user_agent    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE email_tokens (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify', 'reset')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_tokens_user_idx ON email_tokens (user_id, purpose);

-- ---------------------------------------------------------------------------
-- AI providers and models (configured by admins)
-- ---------------------------------------------------------------------------
CREATE TABLE providers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type         text NOT NULL CHECK (type IN ('anthropic', 'openai', 'google', 'openai_compatible')),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  base_url     text,
  api_key_enc  text,                       -- AES-256-GCM; never returned to clients
  api_key_hint text,                       -- last 4 chars, for display
  enabled      boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER providers_touch BEFORE UPDATE ON providers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE models (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id            uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  model_id               text NOT NULL CHECK (length(model_id) BETWEEN 1 AND 200),
  display_name           text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  kind                   text NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'image')),
  enabled                boolean NOT NULL DEFAULT false,
  is_default             boolean NOT NULL DEFAULT false,
  supports_vision        boolean NOT NULL DEFAULT false,
  supports_reasoning     boolean NOT NULL DEFAULT false,
  supports_native_search boolean NOT NULL DEFAULT false,
  supports_documents     boolean NOT NULL DEFAULT true,
  context_window         integer NOT NULL DEFAULT 128000 CHECK (context_window > 0),
  max_output_tokens      integer NOT NULL DEFAULT 8192 CHECK (max_output_tokens > 0),
  input_price_per_mtok   numeric(12,4) NOT NULL DEFAULT 0,
  output_price_per_mtok  numeric(12,4) NOT NULL DEFAULT 0,
  options                jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order             integer NOT NULL DEFAULT 100,
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, model_id, kind)
);

ALTER TABLE users ADD CONSTRAINT users_default_model_fk
  FOREIGN KEY (default_model_id) REFERENCES models(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- Conversations, messages, files, memories
-- ---------------------------------------------------------------------------
CREATE TABLE conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL DEFAULT '' CHECK (length(title) <= 200),
  model_id    uuid REFERENCES models(id) ON DELETE SET NULL,
  archived    boolean NOT NULL DEFAULT false,
  pinned      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user_idx ON conversations (user_id, archived, updated_at DESC);
CREATE INDEX conversations_title_search_idx ON conversations USING gin (to_tsvector('simple', title));

CREATE TABLE files (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  filename         text NOT NULL CHECK (length(filename) BETWEEN 1 AND 255),
  mime             text NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('document', 'image', 'data', 'generated')),
  size_bytes       integer NOT NULL CHECK (size_bytes >= 0),
  sha256           text NOT NULL,
  storage_key      text NOT NULL,
  scan_status      text NOT NULL CHECK (scan_status IN ('clean', 'unscanned')),
  extracted_text   text,
  text_truncated   boolean NOT NULL DEFAULT false,
  meta             jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_user_idx ON files (user_id, created_at DESC);

CREATE TABLE messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role             text NOT NULL CHECK (role IN ('user', 'assistant')),
  content          text NOT NULL DEFAULT '',
  reasoning        text,
  attachments      uuid[] NOT NULL DEFAULT '{}',
  sources          jsonb NOT NULL DEFAULT '[]'::jsonb,
  model_id         uuid REFERENCES models(id) ON DELETE SET NULL,
  model_label      text,
  status           text NOT NULL DEFAULT 'complete' CHECK (status IN ('complete', 'stopped', 'error', 'refused')),
  error_code       text,
  tokens_in        integer NOT NULL DEFAULT 0,
  tokens_out       integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages (conversation_id, created_at);
CREATE INDEX messages_user_search_idx ON messages USING gin (to_tsvector('simple', content));

CREATE TABLE memories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content     text NOT NULL CHECK (length(content) BETWEEN 1 AND 1000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX memories_user_idx ON memories (user_id);

-- ---------------------------------------------------------------------------
-- Usage, limits, moderation, audit, errors, platform settings
-- ---------------------------------------------------------------------------
CREATE TABLE usage_events (
  id               bigserial PRIMARY KEY,
  user_id          uuid REFERENCES users(id) ON DELETE SET NULL,
  model_id         uuid REFERENCES models(id) ON DELETE SET NULL,
  model_label      text,
  provider_type    text,
  kind             text NOT NULL CHECK (kind IN ('chat', 'image', 'search', 'moderation')),
  tokens_in        integer NOT NULL DEFAULT 0,
  tokens_out       integer NOT NULL DEFAULT 0,
  cost_usd         numeric(14,6) NOT NULL DEFAULT 0,
  success          boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_user_time_idx ON usage_events (user_id, created_at);
CREATE INDEX usage_time_idx ON usage_events (created_at);

CREATE TABLE rate_limits (
  bucket        text NOT NULL,
  window_start  timestamptz NOT NULL,
  count         integer NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);

CREATE TABLE abuse_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  subject_user_id  uuid REFERENCES users(id) ON DELETE CASCADE,
  message_id       uuid REFERENCES messages(id) ON DELETE SET NULL,
  source           text NOT NULL CHECK (source IN ('user', 'automatic')),
  reason           text NOT NULL CHECK (reason IN ('harmful', 'inaccurate', 'spam', 'privacy', 'other', 'blocked_term', 'provider_moderation')),
  details          text NOT NULL DEFAULT '' CHECK (length(details) <= 2000),
  excerpt          text NOT NULL DEFAULT '' CHECK (length(excerpt) <= 2000),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  resolution_note  text,
  resolved_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz
);
CREATE INDEX abuse_reports_status_idx ON abuse_reports (status, created_at DESC);

CREATE TABLE audit_logs (
  id           bigserial PRIMARY KEY,
  actor_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  action       text NOT NULL,
  target_type  text,
  target_id    text,
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip           text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_time_idx ON audit_logs (created_at DESC);

CREATE TABLE error_events (
  id          bigserial PRIMARY KEY,
  source      text NOT NULL,
  message     text NOT NULL,
  stack       text,
  context     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX error_events_time_idx ON error_events (created_at DESC);

CREATE TABLE platform_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES users(id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
ALTER TABLE users             ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions          ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_tokens      ENABLE ROW LEVEL SECURITY;
ALTER TABLE providers         ENABLE ROW LEVEL SECURITY;
ALTER TABLE models            ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations     ENABLE ROW LEVEL SECURITY;
ALTER TABLE files             ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages          ENABLE ROW LEVEL SECURITY;
ALTER TABLE memories          ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_events      ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_limits       ENABLE ROW LEVEL SECURITY;
ALTER TABLE abuse_reports     ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE error_events      ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_settings ENABLE ROW LEVEL SECURITY;

-- users: a user sees/updates only their own row; admins manage all; staff can read.
CREATE POLICY users_select ON users FOR SELECT
  USING (id = app_user_id() OR app_is_staff() OR app_is_system());
CREATE POLICY users_update ON users FOR UPDATE
  USING (id = app_user_id() OR app_is_admin() OR app_is_system())
  WITH CHECK (id = app_user_id() OR app_is_admin() OR app_is_system());
CREATE POLICY users_insert ON users FOR INSERT WITH CHECK (app_is_system());
CREATE POLICY users_delete ON users FOR DELETE
  USING (id = app_user_id() OR app_is_admin() OR app_is_system());

-- sessions / tokens / rate limits: only trusted server code paths (system context).
CREATE POLICY sessions_system ON sessions FOR ALL USING (app_is_system()) WITH CHECK (app_is_system());
CREATE POLICY sessions_own_select ON sessions FOR SELECT USING (user_id = app_user_id());
CREATE POLICY sessions_own_delete ON sessions FOR DELETE USING (user_id = app_user_id());
CREATE POLICY email_tokens_system ON email_tokens FOR ALL USING (app_is_system()) WITH CHECK (app_is_system());
CREATE POLICY rate_limits_system ON rate_limits FOR ALL USING (app_is_system()) WITH CHECK (app_is_system());

-- providers: admins only (contains encrypted keys). The chat path reads them in system context.
CREATE POLICY providers_admin ON providers FOR ALL
  USING (app_is_admin() OR app_is_system()) WITH CHECK (app_is_admin() OR app_is_system());

-- models: any signed-in user can read; admins write.
CREATE POLICY models_read ON models FOR SELECT
  USING (app_user_id() IS NOT NULL OR app_is_system());
CREATE POLICY models_write ON models FOR ALL
  USING (app_is_admin() OR app_is_system()) WITH CHECK (app_is_admin() OR app_is_system());

-- Private user content: strictly owner-only (admins do NOT get blanket access to chats).
CREATE POLICY conversations_owner ON conversations FOR ALL
  USING (user_id = app_user_id() OR app_is_system())
  WITH CHECK (user_id = app_user_id() OR app_is_system());
CREATE POLICY messages_owner ON messages FOR ALL
  USING (user_id = app_user_id() OR app_is_system())
  WITH CHECK (user_id = app_user_id() OR app_is_system());
CREATE POLICY files_owner ON files FOR ALL
  USING (user_id = app_user_id() OR app_is_system())
  WITH CHECK (user_id = app_user_id() OR app_is_system());
CREATE POLICY memories_owner ON memories FOR ALL
  USING (user_id = app_user_id() OR app_is_system())
  WITH CHECK (user_id = app_user_id() OR app_is_system());

-- usage: users read their own; admins read all; inserts from server code.
CREATE POLICY usage_read ON usage_events FOR SELECT
  USING (user_id = app_user_id() OR app_is_admin() OR app_is_system());
CREATE POLICY usage_insert ON usage_events FOR INSERT WITH CHECK (app_is_system());

-- abuse reports: users create and read their own; staff manage.
CREATE POLICY reports_insert ON abuse_reports FOR INSERT
  WITH CHECK ((reporter_id = app_user_id() AND source = 'user') OR app_is_system());
CREATE POLICY reports_read ON abuse_reports FOR SELECT
  USING (reporter_id = app_user_id() OR app_is_staff() OR app_is_system());
CREATE POLICY reports_update ON abuse_reports FOR UPDATE
  USING (app_is_staff() OR app_is_system()) WITH CHECK (app_is_staff() OR app_is_system());

-- audit logs: append-only for server code; readable by admins.
CREATE POLICY audit_insert ON audit_logs FOR INSERT WITH CHECK (app_is_system() OR app_is_staff());
CREATE POLICY audit_read ON audit_logs FOR SELECT USING (app_is_admin() OR app_is_system());

CREATE POLICY errors_insert ON error_events FOR INSERT WITH CHECK (true);
CREATE POLICY errors_read ON error_events FOR SELECT USING (app_is_admin() OR app_is_system());
CREATE POLICY errors_delete ON error_events FOR DELETE USING (app_is_admin() OR app_is_system());

CREATE POLICY settings_read ON platform_settings FOR SELECT USING (true);
CREATE POLICY settings_write ON platform_settings FOR ALL
  USING (app_is_admin() OR app_is_system()) WITH CHECK (app_is_admin() OR app_is_system());
