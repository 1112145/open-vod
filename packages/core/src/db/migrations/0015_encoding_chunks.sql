-- How a long source is split up while several workers encode it. Null before and after that.
ALTER TABLE video_versions ADD COLUMN encoding_plan JSONB;

-- A worker claims a chunk for a short time and renews the claim while it encodes. The chunk of a
-- worker that disappeared can be claimed again.
CREATE TABLE encoding_chunks (
  video_version_id UUID NOT NULL REFERENCES video_versions(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  progress REAL NOT NULL DEFAULT 0,
  is_done BOOLEAN NOT NULL DEFAULT false,
  claimed_by UUID,
  claimed_until TIMESTAMPTZ,
  PRIMARY KEY (video_version_id, chunk_index)
);
