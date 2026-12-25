-- Files of this video are gone from storage, but the CDN may still have copies. Kept apart from
-- purged_at, so a CDN that does not answer never holds up the removal from storage.
ALTER TABLE videos ADD COLUMN cdn_purge_due BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX videos_cdn_purge_due_idx ON videos (purged_at) WHERE cdn_purge_due;
