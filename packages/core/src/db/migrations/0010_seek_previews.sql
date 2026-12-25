-- The WebVTT file that maps times to the small pictures shown while seeking. Null until they exist.
ALTER TABLE video_versions ADD COLUMN previews_key TEXT;
