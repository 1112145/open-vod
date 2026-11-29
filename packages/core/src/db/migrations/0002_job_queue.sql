-- Job queue metadata, attempt logs, and pg-boss warning tracking.

CREATE TABLE jobs (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  queue TEXT NOT NULL,
  pg_boss_job_id UUID,
  status TEXT NOT NULL DEFAULT 'queued',
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
  priority INTEGER NOT NULL DEFAULT 50,
  error_code TEXT,
  error_message TEXT,
  staging_prefix TEXT,
  worker_id TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX jobs_video_id_idx ON jobs (video_id, created_at DESC);
CREATE INDEX jobs_pg_boss_job_id_idx ON jobs (pg_boss_job_id);
CREATE INDEX jobs_queue_status_idx ON jobs (queue, status);

CREATE TRIGGER jobs_set_updated_at
  BEFORE UPDATE ON jobs
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

CREATE TABLE job_attempts (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
  worker_id TEXT NOT NULL,
  status TEXT NOT NULL,
  scheduled_delay_seconds DOUBLE PRECISION,
  error_code TEXT,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX job_attempts_job_id_idx ON job_attempts (job_id, attempt_number);

CREATE TABLE queue_warnings (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  warning_type TEXT NOT NULL,
  queue TEXT,
  message TEXT NOT NULL,
  data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
