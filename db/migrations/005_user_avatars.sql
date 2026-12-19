-- Custom profile pictures. Additive only.
-- Stored in the database (AES-256-GCM encrypted by the app, ≤ 512 KB), so they survive
-- redeploys without a storage volume and are removed with the account (ON DELETE CASCADE).
CREATE TABLE IF NOT EXISTS user_avatars (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime        text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  data        bytea NOT NULL CHECK (octet_length(data) <= 600000),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE user_avatars ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS avatar_owner ON user_avatars;
CREATE POLICY avatar_owner ON user_avatars FOR ALL
  USING (user_id = app_user_id() OR app_is_system())
  WITH CHECK (user_id = app_user_id() OR app_is_system());
