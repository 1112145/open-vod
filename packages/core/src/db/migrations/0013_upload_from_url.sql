-- Where the worker fetches the source of a version. Emptied afterwards, because such an address
-- often contains a signature that gives access to the file.
ALTER TABLE video_versions ADD COLUMN source_url TEXT;
