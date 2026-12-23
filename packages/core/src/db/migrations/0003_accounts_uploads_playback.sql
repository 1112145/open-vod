-- Accounts, uploads, processing and playback support for v0.1.

-- Failed sign-ins are counted per key (a hashed email or an IP address), whether or not the
-- email belongs to a user, so the counter never tells an attacker which accounts exist.
CREATE TABLE sign_in_throttles (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ
);

CREATE INDEX sign_in_throttles_window_idx ON sign_in_throttles (window_started_at);

-- Replaced by sign_in_throttles.
ALTER TABLE users
  DROP COLUMN failed_login_attempts,
  DROP COLUMN first_failed_login_at,
  DROP COLUMN locked_until;

-- The ID a client uses for a video in its own system. Unique per library, so an import that
-- runs twice cannot create the same video twice.
ALTER TABLE videos
  ADD COLUMN external_id TEXT
    CHECK (external_id IS NULL OR char_length(external_id) BETWEEN 1 AND 255);

CREATE UNIQUE INDEX videos_library_external_id_uidx
  ON videos (library_id, external_id)
  WHERE external_id IS NOT NULL AND deleted_at IS NULL;

-- Keys and properties of the clean (unencrypted, private) renditions a version is packaged from.
-- Several versions may point at the same files: repackaging reuses them without encoding again.
ALTER TABLE video_versions
  ADD COLUMN clean_renditions JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(clean_renditions) = 'array');

-- A video takes one upload at a time.
CREATE UNIQUE INDEX uploads_one_open_per_video_uidx ON uploads (video_id) WHERE status = 'open';

-- Per-session key request limit, shared by every API replica.
ALTER TABLE playback_sessions
  ADD COLUMN key_window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN key_window_count INTEGER NOT NULL DEFAULT 0 CHECK (key_window_count >= 0);

CREATE INDEX playback_sessions_expires_at_idx ON playback_sessions (expires_at);
