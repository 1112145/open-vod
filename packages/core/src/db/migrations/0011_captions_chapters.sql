-- Captions belong to the video, not to a version, so they stay when its source is replaced.
CREATE TABLE video_captions (
  video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  -- BCP 47, such as "en" or "pt-BR".
  language TEXT NOT NULL,
  label TEXT NOT NULL,
  -- WebVTT.
  content TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (video_id, language)
);

-- [{"start": seconds, "title": "…"}], in order.
ALTER TABLE videos ADD COLUMN chapters JSONB NOT NULL DEFAULT '[]'::jsonb;
