-- Per-user interface and chat preferences (font size, density, streaming, enter-to-send,
-- response tone). Additive: existing rows get an empty object and the app applies defaults.
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE users ADD CONSTRAINT users_preferences_shape
  CHECK (jsonb_typeof(preferences) = 'object' AND pg_column_size(preferences) <= 4096);
