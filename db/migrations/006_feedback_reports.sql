-- In-app "Feedback / Report issue" submissions (bugs, UI/UX, response quality, feature
-- requests). Additive only. Separate from abuse_reports, which is moderation of replies.
CREATE TABLE IF NOT EXISTS feedback_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category         text NOT NULL CHECK (category IN ('bug', 'ux', 'response', 'feature')),
  comment          text NOT NULL CHECK (char_length(comment) BETWEEN 1 AND 4000),
  tags             text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 8),
  -- Optional diagnostics (route, viewport, user agent, recent client errors). NULL when the
  -- user turned "Include diagnostics" off.
  diagnostics      jsonb CHECK (diagnostics IS NULL OR octet_length(diagnostics::text) <= 16384),
  message_id       uuid REFERENCES messages(id) ON DELETE SET NULL,
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feedback_reports_created_idx ON feedback_reports (created_at DESC);
CREATE INDEX IF NOT EXISTS feedback_reports_user_idx ON feedback_reports (user_id);

ALTER TABLE feedback_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS feedback_insert ON feedback_reports;
CREATE POLICY feedback_insert ON feedback_reports FOR INSERT
  WITH CHECK (user_id = app_user_id() OR app_is_system());
DROP POLICY IF EXISTS feedback_read ON feedback_reports;
CREATE POLICY feedback_read ON feedback_reports FOR SELECT
  USING (user_id = app_user_id() OR app_is_staff() OR app_is_system());
DROP POLICY IF EXISTS feedback_update ON feedback_reports;
CREATE POLICY feedback_update ON feedback_reports FOR UPDATE
  USING (app_is_staff() OR app_is_system()) WITH CHECK (app_is_staff() OR app_is_system());
DROP POLICY IF EXISTS feedback_delete ON feedback_reports;
CREATE POLICY feedback_delete ON feedback_reports FOR DELETE
  USING (app_is_admin() OR app_is_system());
