-- Small pictures that cannot be made again from anything else, so they are part of the database
-- backup instead of the media bucket.
CREATE TABLE library_logos (
  library_id UUID PRIMARY KEY REFERENCES libraries(id) ON DELETE CASCADE,
  -- Part of the address, which can be cached for good.
  version TEXT NOT NULL,
  content_type TEXT NOT NULL,
  data BYTEA NOT NULL
);
