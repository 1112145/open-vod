-- Who did what, from where and when. Names are copied and nothing is a foreign key, so an entry
-- still tells its story after the person, key or video is gone.
CREATE TABLE audit_log (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'api_key', 'operator', 'unknown')),
  actor_id UUID,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  library_id UUID,
  library_name TEXT,
  target_id TEXT,
  target_name TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC, id DESC);

CREATE FUNCTION refuse_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Entries of the audit log cannot be changed';
END;
$$;

-- Old entries may still be deleted, by the housekeeping job.
CREATE TRIGGER audit_log_no_update
  BEFORE UPDATE ON audit_log
  FOR EACH ROW
  EXECUTE FUNCTION refuse_audit_change();
