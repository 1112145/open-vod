-- What the players of a session reported so far. A session counts as a view from its first key on.
ALTER TABLE playback_sessions
  ADD COLUMN is_preview BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN viewed_at TIMESTAMPTZ,
  ADD COLUMN watched_seconds DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (watched_seconds >= 0),
  ADD COLUMN loaded_bytes DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (loaded_bytes >= 0);

-- Days are those of UTC. These rows say nothing about who watched, and outlive the sessions.
CREATE TABLE video_daily_stats (
  video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  watched_seconds DOUBLE PRECISION NOT NULL DEFAULT 0,
  loaded_bytes DOUBLE PRECISION NOT NULL DEFAULT 0,
  PRIMARY KEY (video_id, day)
);
CREATE INDEX video_daily_stats_library_idx ON video_daily_stats (library_id, day);

-- Views of the sessions that are still there. Nobody knows how long they were.
UPDATE playback_sessions SET is_preview = true WHERE viewer_id LIKE 'dashboard:%';
UPDATE playback_sessions SET viewed_at = created_at WHERE key_window_count > 0;
INSERT INTO video_daily_stats (video_id, library_id, day, views)
  SELECT video_id, library_id, (viewed_at AT TIME ZONE 'UTC')::date, count(*)
  FROM playback_sessions
  WHERE viewed_at IS NOT NULL AND NOT is_preview
  GROUP BY 1, 2, 3;
