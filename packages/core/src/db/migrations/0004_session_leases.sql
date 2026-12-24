-- Concurrent session limit. A session of the web player counts while the player keeps reporting;
-- one without a heartbeat (native apps) counts until it expires.
ALTER TABLE playback_sessions
  ADD COLUMN heartbeat BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
