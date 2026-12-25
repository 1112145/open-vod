import type { PgBoss, SendOptions } from "pg-boss";
import type { QueryExecutor } from "./db/client.js";
import { uuidv7 } from "./id.js";
import {
  deriveExpireInSeconds,
  getQueueConfig,
  JOB_PRIORITIES,
  stagingBasePrefix,
  WORKER_QUEUES,
} from "./jobs.js";
import {
  ChunkJobDataSchema,
  FetchJobDataSchema,
  ImageJobDataSchema,
  type JobQueueName,
  PackageJobDataSchema,
  ProbeJobDataSchema,
  SpriteJobDataSchema,
  TranscodeJobDataSchema,
  WebhookJobDataSchema,
} from "./schemas.js";

export type JobSender = Pick<PgBoss, "send">;

/** Queue of the housekeeping job that expires abandoned uploads and purges deleted videos. */
export const MAINTENANCE_QUEUE = "maintenance";
export const MAINTENANCE_CRON = "*/10 * * * *";

/** A job whose worker has been silent for this long is given to another worker. */
const JOB_HEARTBEAT_SECONDS = 60;

export interface EnqueueOptions {
  priority?: number | undefined;
  durationSeconds?: number | undefined;
  retryDelay?: number | undefined;
  retryLimit?: number | undefined;
  retryDelayMax?: number | undefined;
  expireInSeconds?: number | undefined;
  /** Starts a new run of the pipeline for a version whose last run failed. */
  restart?: boolean | undefined;
}

export interface EnqueueResult {
  jobId: string;
  /** Null when this stage of this version was already queued, so nothing was added. */
  pgBossJobId: string | null;
}

/** Thrown when another version of the same video still holds the queue. */
export class QueueBusyError extends Error {
  constructor(queue: JobQueueName, videoId: string) {
    super(`Video ${videoId} already has a ${queue} job for another version`);
    this.name = "QueueBusyError";
  }
}

const JOB_SCHEMAS = {
  fetch: FetchJobDataSchema,
  probe: ProbeJobDataSchema,
  transcode: TranscodeJobDataSchema,
  chunk: ChunkJobDataSchema,
  package: PackageJobDataSchema,
  image: ImageJobDataSchema,
  sprite: SpriteJobDataSchema,
  webhook: WebhookJobDataSchema,
} as const;

/** Creates every queue and dead-letter queue. Safe to run at every start of every replica. */
export async function prepareQueues(boss: Pick<PgBoss, "createQueue">): Promise<void> {
  for (const queue of WORKER_QUEUES) {
    await boss.createQueue(queue.deadLetter, { notify: true });
    await boss.createQueue(queue.name, {
      policy: queue.policy,
      deadLetter: queue.deadLetter,
      retryLimit: queue.retryLimit,
      retryDelay: queue.retryDelay,
      retryBackoff: queue.retryBackoff,
      retryDelayMax: queue.retryDelayMax,
      warningQueueSize: queue.warningQueueSize,
      heartbeatSeconds: JOB_HEARTBEAT_SECONDS,
      notify: queue.notify,
    });
  }
  // Exclusive without a key: at most one maintenance job is queued or running.
  await boss.createQueue(MAINTENANCE_QUEUE, { policy: "exclusive", retryLimit: 0, notify: true });
}

/**
 * Queues one processing stage and records it in `jobs`. Pass a transaction client as `db` to
 * queue the job in the same transaction as the change that caused it: either both happen or none.
 */
export async function enqueueJob(
  db: QueryExecutor,
  boss: JobSender,
  queue: JobQueueName,
  rawData: Record<string, unknown>,
  options: EnqueueOptions = {},
): Promise<EnqueueResult> {
  const parsed = JOB_SCHEMAS[queue].parse(rawData) as Record<string, unknown> & {
    jobId?: string;
    videoId?: string;
    version?: number;
    durationSeconds?: number;
  };

  const config = getQueueConfig(queue);
  const jobId = parsed.jobId ?? uuidv7();
  const videoId = queue === "webhook" ? undefined : parsed.videoId;
  // The other queues take one job per video, which keeps two workers off the same files.
  const isExclusive = config.policy === "exclusive";
  const version = parsed.version ?? 1;
  const priority = options.priority ?? JOB_PRIORITIES.normal;
  const retryLimit = options.retryLimit ?? config.retryLimit;

  if (videoId && isExclusive && !options.restart) {
    // A stage that crashed after queueing the next one runs again; do not queue the next one
    // twice. Every run starts with a probe job, so older jobs belong to an earlier run.
    const existing = await db.query<{ id: string }>(
      `SELECT id FROM jobs
       WHERE video_id = $1 AND version = $2 AND queue = $3 AND status <> 'failed'
         AND created_at >= COALESCE(
           (SELECT max(created_at) FROM jobs
            WHERE video_id = $1 AND version = $2 AND queue = 'probe'),
           '-infinity')
       LIMIT 1`,
      [videoId, version, queue],
    );
    if (existing.rows[0]) {
      return { jobId: existing.rows[0].id, pgBossJobId: null };
    }
  }

  const sendOptions: SendOptions = {
    priority,
    expireInSeconds:
      options.expireInSeconds ??
      deriveExpireInSeconds(options.durationSeconds ?? parsed.durationSeconds),
    retryLimit,
    retryDelay: options.retryDelay ?? config.retryDelay,
    retryBackoff: config.retryBackoff,
    retryDelayMax: options.retryDelayMax ?? config.retryDelayMax,
    deadLetter: config.deadLetter,
    heartbeatSeconds: JOB_HEARTBEAT_SECONDS,
    db: { executeSql: (text, values) => db.query(text, values) },
    ...(isExclusive && videoId ? { singletonKey: videoId } : {}),
  };

  const pgBossJobId = await boss.send(queue, { ...parsed, jobId }, sendOptions);
  if (videoId && pgBossJobId === null) {
    throw new QueueBusyError(queue, videoId);
  }

  if (videoId) {
    await db.query(
      `INSERT INTO jobs (id, video_id, version, queue, pg_boss_job_id, status, max_attempts, priority, staging_prefix)
       VALUES ($1, $2, $3, $4, $5, 'queued', $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET pg_boss_job_id = EXCLUDED.pg_boss_job_id`,
      [
        jobId,
        videoId,
        version,
        queue,
        pgBossJobId,
        retryLimit + 1,
        priority,
        queue === "probe" ? null : stagingBasePrefix(queue, videoId, version),
      ],
    );
  }

  return { jobId, pgBossJobId };
}
