-- Titles in other languages: {"vi": "…"}. Viewers of any other language get videos.title.
ALTER TABLE videos ADD COLUMN titles JSONB NOT NULL DEFAULT '{}'::jsonb;

-- The languages of the sound, when a source has several. The first one is part of the renditions;
-- the others are files of their own. Empty for a source with one.
ALTER TABLE video_versions ADD COLUMN clean_audio_tracks JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE video_versions ADD COLUMN audio_tracks JSONB NOT NULL DEFAULT '[]'::jsonb;
