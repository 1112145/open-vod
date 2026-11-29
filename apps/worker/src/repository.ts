import {
  deriveExpireInSeconds,
  getQueueConfig,
  JOB_PRIORITIES,
  type JobQueueName,
  PackageJobDataSchema,
  ProbeJobDataSchema,
  stagingBasePrefix,
  TranscodeJobDataSchema,
  ImageJobDataSchema,
  WebhookJobDataSchema,
  uuidv7,
} from "@open-vod/core";
import type { Pool } from "pg";
import type { PgBoss, SendOptions } from "pg-boss";

export interface JobRow {
  id: string;
  video_id: string;
  version: number;
  queue: string;
  pg_boss_job_id: string | null;
  status: string;
  progress: number;
  attempts: number;
  max_attempts: number;
  priority: number;
  error_code: string | null;
  error_message: string | null;
  staging_prefix: string | null;
  worker_id: string | null;
  started_at: Date | null;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface EnqueueOptions {
  priority?: number | undefined;
  durationSeconds?: number | undefined;
  retryDelay?: number | undefined;
  retryLimit?: number | undefined;
  retryDelayMax?: number | undefined;
  expireInSeconds?: number | undefined;
}

const JOB_SCHEMAS = {
  probe: ProbeJobDataSchema,
  transcode: TranscodeJobDataSchema,
  package: PackageJobDataSchema,
  image: ImageJobDataSchema,
  webhook: WebhookJobDataSchema,
} as const;

/**
 * Persistence layer for application job status, attempt logs, FFmpeg progress,
 * video processing state, and queue warnings in Postgres.
 */
export class JobRepository {
  private hasVideoVersionsChecked = false;
  private hasVideoVersions = false;

  constructor(private readonly pool: Pool) {}

  private async supportsVideoVersions(): Promise<boolean> {
    if (!this.hasVideoVersionsChecked) {
      const res = await this.pool.query<{ exists: string | null }>(
        "SELECT to_regclass('public.video_versions')::text AS exists",
      );
      this.hasVideoVersions = Boolean(res.rows[0]?.exists);
      this.hasVideoVersionsChecked = true;
    }
    return this.hasVideoVersions;
  }

  async ensureVideoRow(params: {
    videoId: string;
    title?: string;
    status?: string;
    version?: number;
    libraryId?: string;
  }): Promise<void> {
    const librariesRes = await this.pool.query<{ exists: string | null }>(
      "SELECT to_regclass('public.libraries')::text AS exists",
    );
    const hasLibraries = Boolean(librariesRes.rows[0]?.exists);

    let libraryId = params.libraryId ?? null;
    if (hasLibraries && !libraryId) {
      const existingLib = await this.pool.query<{ id: string }>(
        "SELECT id FROM libraries LIMIT 1",
      );
      if (existingLib.rows[0]) {
        libraryId = existingLib.rows[0].id;
      } else {
        libraryId = uuidv7();
        await this.pool.query(
          `INSERT INTO libraries (id, name, slug)
           VALUES ($1, 'Default', $2)
           ON CONFLICT DO NOTHING`,
          [libraryId, `default-${libraryId.slice(0, 8)}`],
        );
      }
    }

    await this.pool.query(
      `INSERT INTO videos (id, library_id, title, status, latest_version_number)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [
        params.videoId,
        libraryId,
        params.title ?? "",
        params.status ?? "processing",
        params.version ?? 1,
      ],
    );
  }

  async createJobRecord(params: {
    jobId: string;
    videoId: string;
    version: number;
    queue: JobQueueName;
    maxAttempts: number;
    priority: number;
    stagingPrefix?: string | undefined;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO jobs (id, video_id, version, queue, status, max_attempts, priority, staging_prefix)
       VALUES ($1, $2, $3, $4, 'queued', $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [
        params.jobId,
        params.videoId,
        params.version,
        params.queue,
        params.maxAttempts,
        params.priority,
        params.stagingPrefix ?? null,
      ],
    );
  }

  async attachPgBossJobId(jobId: string, pgBossJobId: string | null): Promise<void> {
    if (!pgBossJobId) return;
    await this.pool.query(
      `UPDATE jobs SET pg_boss_job_id = $2, updated_at = now() WHERE id = $1`,
      [jobId, pgBossJobId],
    );
  }

  async recordAttemptStart(params: {
    attemptId: string;
    jobId: string;
    pgBossJobId: string;
    videoId: string;
    version: number;
    queue: JobQueueName;
    workerId: string;
    attemptNumber: number;
    maxAttempts: number;
    priority: number;
    startAfter?: Date | undefined;
    stagingPrefix?: string | undefined;
  }): Promise<void> {
    await this.createJobRecord({
      jobId: params.jobId,
      videoId: params.videoId,
      version: params.version,
      queue: params.queue,
      maxAttempts: params.maxAttempts,
      priority: params.priority,
      stagingPrefix: params.stagingPrefix,
    });

    await this.pool.query(
      `UPDATE jobs
       SET status = 'active',
           pg_boss_job_id = COALESCE(pg_boss_job_id, $2),
           attempts = GREATEST(attempts, $3),
           worker_id = $4,
           staging_prefix = COALESCE($5, staging_prefix),
           started_at = COALESCE(started_at, now()),
           updated_at = now()
       WHERE id = $1`,
      [
        params.jobId,
        params.pgBossJobId,
        params.attemptNumber,
        params.workerId,
        params.stagingPrefix ?? null,
      ],
    );

    await this.pool.query(
      `UPDATE videos
       SET status = CASE WHEN status IN ('ready', 'deleted') THEN status ELSE 'processing' END,
           error_code = NULL,
           error_message = NULL,
           updated_at = now()
       WHERE id = $1`,
      [params.videoId],
    );

    if (params.attemptNumber > 1 && params.startAfter !== undefined) {
      await this.pool.query(
        `UPDATE job_attempts
         SET scheduled_delay_seconds = GREATEST(0, EXTRACT(EPOCH FROM ($3::timestamptz - finished_at)))
         WHERE job_id = $1 AND attempt_number = $2 AND finished_at IS NOT NULL`,
        [params.jobId, params.attemptNumber - 1, params.startAfter.toISOString()],
      );
    }

    await this.pool.query(
      `INSERT INTO job_attempts (id, job_id, attempt_number, worker_id, status, started_at)
       VALUES ($1, $2, $3, $4, 'active', now())`,
      [params.attemptId, params.jobId, params.attemptNumber, params.workerId],
    );
  }

  async updateJobProgress(
    jobId: string,
    videoId: string,
    version: number,
    progress: number,
  ): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(progress)));
    await this.pool.query(
      `UPDATE jobs SET progress = $2, updated_at = now() WHERE id = $1`,
      [jobId, clamped],
    );
    await this.pool.query(
      `UPDATE videos SET progress = $2, updated_at = now() WHERE id = $1 AND status = 'processing'`,
      [videoId, clamped],
    );
    if (await this.supportsVideoVersions()) {
      await this.pool.query(
        `UPDATE video_versions SET progress = $3, updated_at = now()
         WHERE video_id = $1 AND version = $2 AND status = 'processing'`,
        [videoId, version, clamped],
      );
    }
  }

  async recordAttemptSuccess(params: {
    attemptId: string;
    jobId: string;
  }): Promise<void> {
    await this.pool.query(
      `UPDATE job_attempts
       SET status = 'completed', finished_at = now()
       WHERE id = $1`,
      [params.attemptId],
    );
    await this.pool.query(
      `UPDATE jobs
       SET status = 'completed',
           progress = 100,
           staging_prefix = NULL,
           error_code = NULL,
           error_message = NULL,
           completed_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [params.jobId],
    );
  }

  async recordAttemptFailure(params: {
    attemptId: string;
    jobId: string;
    willRetry: boolean;
    errorCode: string;
    errorMessage: string;
  }): Promise<void> {
    await this.pool.query(
      `UPDATE job_attempts
       SET status = 'failed',
           error_code = $2,
           error_message = $3,
           finished_at = now()
       WHERE id = $1`,
      [params.attemptId, params.errorCode, params.errorMessage],
    );
    await this.pool.query(
      `UPDATE jobs
       SET status = $2,
           error_code = $3,
           error_message = $4,
           completed_at = CASE WHEN $2 = 'failed' THEN now() ELSE NULL END,
           updated_at = now()
       WHERE id = $1`,
      [
        params.jobId,
        params.willRetry ? "retrying" : "failed",
        params.errorCode,
        params.errorMessage,
      ],
    );
  }

  async markVideoProbed(params: {
    videoId: string;
    version: number;
    durationSeconds: number;
    width: number;
    height: number;
    fps: number;
    hasAudio: boolean;
  }): Promise<void> {
    await this.pool.query(
      `UPDATE videos
       SET duration_seconds = $2,
           width = $3,
           height = $4,
           updated_at = now()
       WHERE id = $1`,
      [params.videoId, params.durationSeconds, params.width, params.height],
    );
    if (await this.supportsVideoVersions()) {
      await this.pool.query(
        `UPDATE video_versions
         SET duration_seconds = $3,
             width = $4,
             height = $5,
             fps = $6,
             has_audio = $7,
             updated_at = now()
         WHERE video_id = $1 AND version = $2`,
        [
          params.videoId,
          params.version,
          params.durationSeconds,
          params.width,
          params.height,
          params.fps,
          params.hasAudio,
        ],
      );
    }
  }

  async markVideoReady(params: {
    videoId: string;
    version: number;
    mediaPrefix: string;
    renditions: unknown[];
  }): Promise<void> {
    await this.pool.query(
      `UPDATE videos
       SET status = 'ready',
           progress = 100,
           latest_version_number = GREATEST(latest_version_number, $2),
           error_code = NULL,
           error_message = NULL,
           updated_at = now()
       WHERE id = $1`,
      [params.videoId, params.version],
    );
    if (await this.supportsVideoVersions()) {
      const versionRes = await this.pool.query<{ id: string }>(
        `UPDATE video_versions
         SET status = 'ready',
             progress = 100,
             media_prefix = $3,
             renditions = $4::jsonb,
             ready_at = now(),
             updated_at = now()
         WHERE video_id = $1 AND version = $2
         RETURNING id`,
        [params.videoId, params.version, params.mediaPrefix, JSON.stringify(params.renditions)],
      );
      const versionId = versionRes.rows[0]?.id;
      if (versionId) {
        await this.pool.query(
          `UPDATE videos SET current_version_id = $2, updated_at = now() WHERE id = $1`,
          [params.videoId, versionId],
        );
      }
    }
  }

  async markVideoFailed(params: {
    jobId?: string | undefined;
    videoId: string;
    version: number;
    errorCode: string;
    errorMessage: string;
  }): Promise<void> {
    if (params.jobId) {
      await this.pool.query(
        `UPDATE jobs
         SET status = 'failed',
             staging_prefix = NULL,
             error_code = $2,
             error_message = $3,
             completed_at = COALESCE(completed_at, now()),
             updated_at = now()
         WHERE id = $1`,
        [params.jobId, params.errorCode, params.errorMessage],
      );
    }

    await this.pool.query(
      `UPDATE videos
       SET status = 'failed',
           error_code = $2,
           error_message = $3,
           updated_at = now()
       WHERE id = $1`,
      [params.videoId, params.errorCode, params.errorMessage],
    );

    if (await this.supportsVideoVersions()) {
      await this.pool.query(
        `UPDATE video_versions
         SET status = 'failed',
             error_code = $3,
             error_message = $4,
             updated_at = now()
         WHERE video_id = $1 AND version = $2`,
        [params.videoId, params.version, params.errorCode, params.errorMessage],
      );
    }
  }

  async recordQueueWarning(params: {
    warningType: string;
    queue?: string | undefined;
    message: string;
    data?: unknown;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO queue_warnings (id, warning_type, queue, message, data)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        uuidv7(),
        params.warningType,
        params.queue ?? null,
        params.message,
        params.data !== undefined ? JSON.stringify(params.data) : null,
      ],
    );
  }

  async findJob(jobId: string): Promise<JobRow | null> {
    const res = await this.pool.query<JobRow>("SELECT * FROM jobs WHERE id = $1", [jobId]);
    return res.rows[0] ?? null;
  }

  async enqueueProcessingJob<Q extends JobQueueName>(
    boss: Pick<PgBoss, "send">,
    queue: Q,
    rawData: Record<string, unknown>,
    options: EnqueueOptions = {},
  ): Promise<{ jobId: string; pgBossJobId: string | null }> {
    const parsed = JOB_SCHEMAS[queue].parse(rawData) as Record<string, unknown> & {
      jobId?: string;
      videoId?: string;
      version?: number;
      durationSeconds?: number;
    };

    const config = getQueueConfig(queue);
    const jobId = parsed.jobId ?? uuidv7();
    const videoId = parsed.videoId;
    const version = parsed.version ?? 1;
    const priority = options.priority ?? JOB_PRIORITIES.normal;
    const retryLimit = options.retryLimit ?? config.retryLimit;
    const retryDelay = options.retryDelay ?? config.retryDelay;
    const retryDelayMax = options.retryDelayMax ?? config.retryDelayMax;
    const durationSeconds = options.durationSeconds ?? parsed.durationSeconds;
    const expireInSeconds = options.expireInSeconds ?? deriveExpireInSeconds(durationSeconds);

    if (videoId) {
      await this.createJobRecord({
        jobId,
        videoId,
        version,
        queue,
        maxAttempts: retryLimit + 1,
        priority,
        stagingPrefix:
          queue === "probe" || queue === "webhook"
            ? undefined
            : stagingBasePrefix(queue, videoId, version),
      });
    }

    const sendOptions: SendOptions = {
      priority,
      expireInSeconds,
      retryLimit,
      retryDelay,
      retryBackoff: config.retryBackoff,
      retryDelayMax,
      deadLetter: config.deadLetter,
      ...(videoId && queue !== "webhook" ? { singletonKey: videoId } : {}),
    };

    const pgBossJobId = await boss.send(queue, { ...parsed, jobId }, sendOptions);
    if (videoId) {
      await this.attachPgBossJobId(jobId, pgBossJobId);
    }

    return { jobId, pgBossJobId };
  }
}
