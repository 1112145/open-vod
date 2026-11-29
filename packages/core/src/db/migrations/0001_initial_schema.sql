-- Initial open-vod PostgreSQL schema (v0.1 baseline)
-- Every business table carries library_id for tenant isolation.
-- Instance tables (users, user_identities, user_sessions, invitations, instance_settings) do not.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Immutable unaccent wrapper required for generated tsvector columns and GIN indexes.
CREATE OR REPLACE FUNCTION immutable_unaccent(text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
STRICT
AS $$
  SELECT public.unaccent('public.unaccent', $1);
$$;

-- RFC 9562 time-sortable UUIDv7 generator (48-bit Unix ms timestamp + version 7 + variant 10xx).
CREATE OR REPLACE FUNCTION uuidv7()
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
AS $$
DECLARE
  ts_ms BIGINT;
  b BYTEA;
BEGIN
  ts_ms := floor(extract(epoch FROM clock_timestamp()) * 1000)::BIGINT;
  b := public.gen_random_bytes(16);
  b := set_byte(b, 0, ((ts_ms >> 40) & 255)::INT);
  b := set_byte(b, 1, ((ts_ms >> 32) & 255)::INT);
  b := set_byte(b, 2, ((ts_ms >> 24) & 255)::INT);
  b := set_byte(b, 3, ((ts_ms >> 16) & 255)::INT);
  b := set_byte(b, 4, ((ts_ms >> 8) & 255)::INT);
  b := set_byte(b, 5, (ts_ms & 255)::INT);
  b := set_byte(b, 6, (get_byte(b, 6) & 15) | 112);
  b := set_byte(b, 8, (get_byte(b, 8) & 63) | 128);
  RETURN encode(b, 'hex')::uuid;
END;
$$;

-- Shared trigger function to maintain updated_at on mutable tables.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

-- Instance-level configuration and master key verification record.
CREATE TABLE instance_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER instance_settings_set_updated_at
  BEFORE UPDATE ON instance_settings
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- Instance users. password_hash is NULL for users who only sign in through an external provider.
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  email TEXT NOT NULL,
  name TEXT,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')),
  role_managed_by TEXT,
  email_verified BOOLEAN NOT NULL DEFAULT false,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  first_failed_login_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  totp_secret_wrapped TEXT,
  totp_enabled BOOLEAN NOT NULL DEFAULT false,
  totp_recovery_code_hashes JSONB NOT NULL DEFAULT '[]'::jsonb,
  disabled_at TIMESTAMPTZ,
  last_sign_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX users_email_lower_uidx ON users (lower(email));

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- External identity links (OIDC/OAuth2/trusted header) keyed by provider + stable subject.
CREATE TABLE user_identities (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  email TEXT,
  refresh_token_wrapped TEXT,
  raw_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, subject)
);

CREATE INDEX user_identities_user_id_idx ON user_identities (user_id);

CREATE TRIGGER user_identities_set_updated_at
  BEFORE UPDATE ON user_identities
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- Dashboard sessions shared across all auth providers; token stored only as SHA-256 hash.
CREATE TABLE user_sessions (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  identity_id UUID REFERENCES user_identities(id) ON DELETE SET NULL,
  provider TEXT NOT NULL DEFAULT 'local',
  token_hash TEXT NOT NULL UNIQUE,
  ip_address TEXT,
  user_agent TEXT,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX user_sessions_user_id_idx ON user_sessions (user_id);
CREATE INDEX user_sessions_expires_at_idx ON user_sessions (expires_at);

-- Single-use, expiring invitation and one-time sign-in / reset links (token stored only as SHA-256 hash).
CREATE TABLE invitations (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  kind TEXT NOT NULL DEFAULT 'invite' CHECK (kind IN ('invite', 'password_reset', 'one_time_sign_in')),
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX invitations_email_lower_idx ON invitations (lower(email));
CREATE INDEX invitations_expires_at_idx ON invitations (expires_at);

-- Libraries: tenant root for videos, collections, API keys, playback sessions, and settings.
CREATE TABLE libraries (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  allowed_origins TEXT[] NOT NULL DEFAULT '{}',
  embed_secrets JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(embed_secrets) = 'array' AND jsonb_array_length(embed_secrets) <= 2),
  strict_mode BOOLEAN NOT NULL DEFAULT false,
  watermark_enabled BOOLEAN NOT NULL DEFAULT true,
  max_concurrent_sessions INTEGER
    CHECK (max_concurrent_sessions IS NULL OR max_concurrent_sessions > 0),
  key_rotation_segments INTEGER NOT NULL DEFAULT 0
    CHECK (key_rotation_segments >= 0),
  encoding_ladder JSONB,
  player_theme JSONB NOT NULL DEFAULT '{}'::jsonb,
  webhook_url TEXT,
  webhook_secret_wrapped TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER libraries_set_updated_at
  BEFORE UPDATE ON libraries
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- Scoped API keys bound to a library; only the hash is stored.
CREATE TABLE api_keys (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('full', 'playback')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX api_keys_library_id_idx ON api_keys (library_id);

-- Nested video collections scoped to a library.
CREATE TABLE collections (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  parent_id UUID,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, library_id),
  FOREIGN KEY (parent_id, library_id) REFERENCES collections(id, library_id) ON DELETE RESTRICT,
  CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE UNIQUE INDEX collections_root_name_uidx
  ON collections (library_id, name)
  WHERE parent_id IS NULL;
CREATE UNIQUE INDEX collections_child_name_uidx
  ON collections (library_id, parent_id, name)
  WHERE parent_id IS NOT NULL;
CREATE INDEX collections_library_parent_idx ON collections (library_id, parent_id);

CREATE TRIGGER collections_set_updated_at
  BEFORE UPDATE ON collections
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- Videos scoped to a library, with accent-insensitive full-text search.
CREATE TABLE videos (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  collection_id UUID,
  title TEXT NOT NULL,
  search_vector TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('simple', immutable_unaccent(title))
  ) STORED,
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'uploading', 'uploaded', 'processing', 'ready', 'failed', 'deleted')),
  current_version_id UUID,
  latest_version_number INTEGER NOT NULL DEFAULT 0 CHECK (latest_version_number >= 0),
  duration_seconds DOUBLE PRECISION CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  progress SMALLINT NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
  error_code TEXT,
  error_message TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  deleted_at TIMESTAMPTZ,
  purged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, library_id),
  FOREIGN KEY (collection_id, library_id) REFERENCES collections(id, library_id) ON DELETE RESTRICT
);

CREATE INDEX videos_library_created_idx ON videos (library_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX videos_library_status_idx ON videos (library_id, status)
  WHERE deleted_at IS NULL;
CREATE INDEX videos_library_collection_idx ON videos (library_id, collection_id)
  WHERE deleted_at IS NULL;
CREATE INDEX videos_deleted_purge_idx ON videos (deleted_at)
  WHERE deleted_at IS NOT NULL AND purged_at IS NULL;
CREATE INDEX videos_search_vector_idx ON videos USING GIN (search_vector);
CREATE INDEX videos_title_trgm_idx ON videos USING GIN (lower(immutable_unaccent(title)) gin_trgm_ops);

CREATE TRIGGER videos_set_updated_at
  BEFORE UPDATE ON videos
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- Immutable video versions so replacing a source or repackaging preserves live playback until ready.
CREATE TABLE video_versions (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  video_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'uploading', 'uploaded', 'processing', 'ready', 'failed', 'deleted')),
  source_key TEXT,
  source_size_bytes BIGINT CHECK (source_size_bytes IS NULL OR source_size_bytes > 0),
  source_content_type TEXT,
  renditions_prefix TEXT,
  media_prefix TEXT,
  duration_seconds DOUBLE PRECISION CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  fps DOUBLE PRECISION CHECK (fps IS NULL OR fps > 0),
  has_audio BOOLEAN,
  renditions JSONB NOT NULL DEFAULT '[]'::jsonb,
  poster_webp_key TEXT,
  poster_jpeg_key TEXT,
  progress SMALLINT NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
  error_code TEXT,
  error_message TEXT,
  ready_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, library_id),
  UNIQUE (id, video_id, library_id),
  UNIQUE (video_id, version),
  FOREIGN KEY (video_id, library_id) REFERENCES videos(id, library_id) ON DELETE CASCADE
);

CREATE INDEX video_versions_library_id_idx ON video_versions (library_id);
CREATE INDEX video_versions_video_id_idx ON video_versions (video_id, version DESC);

CREATE TRIGGER video_versions_set_updated_at
  BEFORE UPDATE ON video_versions
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

ALTER TABLE videos
  ADD CONSTRAINT videos_current_version_fk
  FOREIGN KEY (current_version_id, id, library_id)
  REFERENCES video_versions(id, video_id, library_id)
  DEFERRABLE INITIALLY DEFERRED;

-- AES-128 content keys wrapped with KEY_ENCRYPTION_KEY (never stored in object storage).
CREATE TABLE content_keys (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  video_id UUID NOT NULL,
  video_version_id UUID NOT NULL,
  key_index INTEGER NOT NULL DEFAULT 0 CHECK (key_index >= 0),
  segment_start INTEGER NOT NULL DEFAULT 0 CHECK (segment_start >= 0),
  segment_end INTEGER CHECK (segment_end IS NULL OR segment_end >= segment_start),
  wrapped_key TEXT NOT NULL,
  algorithm TEXT NOT NULL DEFAULT 'AES-128-CBC' CHECK (algorithm IN ('AES-128-CBC')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (video_version_id, key_index),
  FOREIGN KEY (video_version_id, video_id, library_id)
    REFERENCES video_versions(id, video_id, library_id) ON DELETE CASCADE
);

CREATE INDEX content_keys_library_id_idx ON content_keys (library_id);
CREATE INDEX content_keys_video_version_idx ON content_keys (video_version_id, key_index);

-- Direct-to-S3 multipart uploads tracked per video and library.
CREATE TABLE uploads (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  video_id UUID NOT NULL,
  video_version_id UUID,
  s3_upload_id TEXT NOT NULL,
  object_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  part_size_bytes INTEGER NOT NULL CHECK (part_size_bytes >= 5242880),
  part_count INTEGER NOT NULL CHECK (part_count > 0 AND part_count <= 10000),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'completed', 'aborted', 'expired')),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  aborted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (video_id, library_id) REFERENCES videos(id, library_id) ON DELETE CASCADE,
  FOREIGN KEY (video_version_id, video_id, library_id)
    REFERENCES video_versions(id, video_id, library_id) ON DELETE SET NULL (video_version_id)
);

CREATE INDEX uploads_library_id_idx ON uploads (library_id);
CREATE INDEX uploads_video_id_idx ON uploads (video_id);
CREATE INDEX uploads_open_activity_idx ON uploads (last_activity_at)
  WHERE status = 'open';

CREATE TRIGGER uploads_set_updated_at
  BEFORE UPDATE ON uploads
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- Short-lived playback sessions binding one video version, viewer, and origin.
CREATE TABLE playback_sessions (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  video_id UUID NOT NULL,
  video_version_id UUID NOT NULL,
  viewer_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  watermark_text TEXT,
  origin TEXT,
  session_key_wrapped TEXT,
  ip_address TEXT,
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (video_version_id, video_id, library_id)
    REFERENCES video_versions(id, video_id, library_id) ON DELETE CASCADE
);

CREATE INDEX playback_sessions_library_id_idx ON playback_sessions (library_id);
CREATE INDEX playback_sessions_video_id_idx ON playback_sessions (video_id);
CREATE INDEX playback_sessions_active_viewer_idx
  ON playback_sessions (library_id, viewer_id, expires_at)
  WHERE revoked_at IS NULL;

-- Standard Webhooks delivery tracking scoped to a library.
CREATE TABLE webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  video_id UUID,
  webhook_id TEXT NOT NULL,
  event TEXT NOT NULL,
  target_url TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'delivered', 'failed', 'exhausted')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_status_code INTEGER,
  last_error TEXT,
  first_attempt_at TIMESTAMPTZ,
  last_attempt_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (video_id, library_id)
    REFERENCES videos(id, library_id) ON DELETE SET NULL (video_id)
);

CREATE INDEX webhook_deliveries_library_created_idx
  ON webhook_deliveries (library_id, created_at DESC);
CREATE INDEX webhook_deliveries_pending_idx
  ON webhook_deliveries (status, created_at)
  WHERE status IN ('pending', 'failed');

CREATE TRIGGER webhook_deliveries_set_updated_at
  BEFORE UPDATE ON webhook_deliveries
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
