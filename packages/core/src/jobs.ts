import type { JobQueueName } from "./schemas.js";

export type QueuePolicy = "standard" | "exclusive";

export interface QueueConfig {
  name: JobQueueName;
  deadLetter: string;
  policy: QueuePolicy;
  /** Number of retries after the initial attempt (2 retries = 3 total attempts). */
  retryLimit: number;
  retryDelay: number;
  retryBackoff: boolean;
  retryDelayMax: number;
  warningQueueSize: number;
  notify: boolean;
}

export const PROCESSING_QUEUE_NAMES: readonly JobQueueName[] = [
  "probe",
  "transcode",
  "package",
  "image",
];

/**
 * Queue definitions aligned with ADR 0002 and bdd/features/processing/jobs.feature.
 * Processing queues allow 2 retries after the initial attempt (3 total attempts)
 * with exponential backoff and use the "exclusive" policy with singletonKey=videoId
 * so one video is never processed twice at the same time.
 */
export const WORKER_QUEUES: readonly QueueConfig[] = [
  {
    name: "fetch",
    deadLetter: "fetch.dlq",
    policy: "exclusive",
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 600,
    warningQueueSize: 100,
    notify: true,
  },
  {
    name: "probe",
    deadLetter: "probe.dlq",
    policy: "exclusive",
    retryLimit: 2,
    retryDelay: 15,
    retryBackoff: true,
    retryDelayMax: 300,
    warningQueueSize: 100,
    notify: true,
  },
  {
    name: "transcode",
    deadLetter: "transcode.dlq",
    policy: "exclusive",
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 600,
    warningQueueSize: 50,
    notify: true,
  },
  {
    name: "chunk",
    deadLetter: "chunk.dlq",
    // Several workers help with one video at the same time.
    policy: "standard",
    // The worker that asked for help encodes the chunk itself when this one fails.
    retryLimit: 0,
    retryDelay: 15,
    retryBackoff: true,
    retryDelayMax: 300,
    warningQueueSize: 1000,
    notify: true,
  },
  {
    name: "package",
    deadLetter: "package.dlq",
    policy: "exclusive",
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 600,
    warningQueueSize: 50,
    notify: true,
  },
  {
    name: "image",
    deadLetter: "image.dlq",
    policy: "exclusive",
    retryLimit: 2,
    retryDelay: 15,
    retryBackoff: true,
    retryDelayMax: 300,
    warningQueueSize: 100,
    notify: true,
  },
  {
    name: "sprite",
    deadLetter: "sprite.dlq",
    policy: "exclusive",
    retryLimit: 2,
    retryDelay: 15,
    retryBackoff: true,
    retryDelayMax: 300,
    warningQueueSize: 100,
    notify: true,
  },
  {
    name: "webhook",
    deadLetter: "webhook.dlq",
    policy: "standard",
    // More than fit into the 24 hours after which a delivery is given up.
    retryLimit: 100,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 3600,
    warningQueueSize: 200,
    notify: true,
  },
];

export function getQueueConfig(name: JobQueueName): QueueConfig {
  const config = WORKER_QUEUES.find((queue) => queue.name === name);
  if (!config) {
    throw new Error(`Unknown worker queue: ${name}`);
  }
  return config;
}

/** Higher priority jobs are claimed before lower priority jobs in pg-boss. */
export const JOB_PRIORITIES = {
  interactive: 100,
  normal: 50,
  bulk: 10,
  reprocess: 10,
} as const;

export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

const MIN_EXPIRE_SECONDS = 300;
const DEFAULT_EXPIRE_SECONDS = 900;
const MAX_PG_BOSS_EXPIRE_SECONDS = 1_209_600; // 14 days

/**
 * Derives a pg-boss job expiration timeout from video duration so stuck FFmpeg
 * runs fail and retry instead of holding a worker indefinitely.
 */
export function deriveExpireInSeconds(durationSeconds?: number): number {
  if (durationSeconds === undefined || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return DEFAULT_EXPIRE_SECONDS;
  }
  const scaled = Math.ceil(durationSeconds * 4) + MIN_EXPIRE_SECONDS;
  return Math.min(MAX_PG_BOSS_EXPIRE_SECONDS, Math.max(MIN_EXPIRE_SECONDS, scaled));
}

export function stagingBasePrefix(queue: JobQueueName, videoId: string, version: number): string {
  return `_tmp/${queue}/${videoId}/v${version}/`;
}

export function stagingAttemptPrefix(
  queue: JobQueueName,
  videoId: string,
  version: number,
  attemptId: string,
): string {
  return `${stagingBasePrefix(queue, videoId, version)}${attemptId}/`;
}

export function renditionsTargetPrefix(videoId: string, version: number): string {
  return `renditions/${videoId}/v${version}/`;
}

export function mediaTargetPrefix(videoId: string, version: number): string {
  return `videos/${videoId}/v${version}/`;
}

export function imagesTargetPrefix(videoId: string, version: number): string {
  return `images/${videoId}/v${version}/`;
}

/**
 * Not in the folder of the segments, which packaging empties before it writes to it, but below
 * videos/, where a CDN asks for signatures.
 */
export function previewsTargetPrefix(videoId: string, version: number): string {
  return `videos/${videoId}/previews-v${version}/`;
}

export interface SqlQueryable {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

/**
 * Idempotent Postgres DDL for processing jobs, attempts, and queue warnings
 * when running outside the full database migration step (for example unit/worker smoke runs).
 */
export const PROCESSING_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY,
  video_id uuid NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,
  queue text NOT NULL,
  pg_boss_job_id uuid,
  status text NOT NULL DEFAULT 'queued',
  progress integer NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  priority integer NOT NULL DEFAULT 50,
  error_code text,
  error_message text,
  staging_prefix text,
  worker_id text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS jobs_video_id_idx ON jobs (video_id, created_at DESC);
CREATE INDEX IF NOT EXISTS jobs_pg_boss_job_id_idx ON jobs (pg_boss_job_id);
CREATE INDEX IF NOT EXISTS jobs_queue_status_idx ON jobs (queue, status);

CREATE TABLE IF NOT EXISTS job_attempts (
  id uuid PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  attempt_number integer NOT NULL,
  worker_id text NOT NULL,
  status text NOT NULL,
  scheduled_delay_seconds double precision,
  error_code text,
  error_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS job_attempts_job_id_idx ON job_attempts (job_id, attempt_number);

CREATE TABLE IF NOT EXISTS queue_warnings (
  id uuid PRIMARY KEY,
  warning_type text NOT NULL,
  queue text,
  message text NOT NULL,
  data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;

export async function ensureProcessingTables(db: SqlQueryable): Promise<void> {
  await db.query(PROCESSING_SCHEMA_SQL);
}
