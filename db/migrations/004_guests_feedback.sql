-- Guest accounts and per-message feedback. Additive only: existing data is untouched.

-- Guests are real, server-side accounts (so row-level security, quotas and data deletion
-- work exactly as for everyone else) that have no usable password and are removed after
-- a few days of inactivity.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_guest boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS users_guest_idx ON users (created_at) WHERE is_guest;

-- Users may not turn a guest account into a regular one (or back) themselves.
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
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.is_guest IS DISTINCT FROM OLD.is_guest THEN
      RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Thumbs up / down on assistant replies. One rating per message; owner-only, staff can read.
CREATE TABLE IF NOT EXISTS message_feedback (
  message_id  uuid PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating      smallint NOT NULL CHECK (rating IN (-1, 1)),
  comment     text NOT NULL DEFAULT '' CHECK (length(comment) <= 1000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS message_feedback_user_idx ON message_feedback (user_id);
CREATE INDEX IF NOT EXISTS message_feedback_created_idx ON message_feedback (created_at DESC);
ALTER TABLE message_feedback ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS feedback_owner ON message_feedback;
CREATE POLICY feedback_owner ON message_feedback FOR ALL
  USING (user_id = app_user_id() OR app_is_system())
  WITH CHECK (user_id = app_user_id() OR app_is_system());
DROP POLICY IF EXISTS feedback_staff_read ON message_feedback;
CREATE POLICY feedback_staff_read ON message_feedback FOR SELECT USING (app_is_staff());
