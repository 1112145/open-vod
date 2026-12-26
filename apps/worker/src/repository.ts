import {
  announceVideoEvent,
  type AudioInput,
  enqueueJob,
  type EnqueueOptions,
  enqueuePackaging,
  type EnqueueResult,
  ensureContentKeys,
  type JobQueueName,
  type JobSender,
  lockVideo,
  type PackagedAudio,
  type PackagedRendition,
  type RenditionInput,
  type RenditionName,
  uuidv7,
  type VideoVersionRow,
  withTransaction,
} from "@open-vod/core";
import type { Pool } from "pg";
import { ProcessingError } from "./errors.js";
import type { EncodingPlan } from "./chunks.js";
import type { ProbeResult } from "./ffmpeg.js";

/** The stages that make a version playable, and the share of the progress bar each one gets. */
const STAGE_PROGRESS: Partial<Record<JobQueueName, readonly [from: number, to: number]>> = {
  // The later stages have the whole bar, which waits for them when a file had to be fetched.
  fetch: [0, 20],
  probe: [0, 2],
  transcode: [2, 90],
  package: [90, 100],
};

/** A chunk whose worker has been silent for this long can be claimed by another one. */
const CHUNK_CLAIM_SECONDS = 120;

export interface ChunkClaim {
  versionId: string;
  claimId: string;
}

export interface VersionRef {
  videoId: string;
  version: number;
}

/** Reads and writes jobs, attempts, videos and queue warnings in Postgres. */
export class JobRepository {
  constructor(
    private readonly pool: Pool,
    private readonly boss: JobSender,
  ) {}

  /** The version a job works on, or null when it or its video was deleted in the meantime. */
  async findVersion({ videoId, version }: VersionRef): Promise<VideoVersionRow | null> {
    const res = await this.pool.query<VideoVersionRow>(
      `SELECT ver.* FROM video_versions ver
       JOIN videos v ON v.id = ver.video_id
       WHERE ver.video_id = $1 AND ver.version = $2 AND v.deleted_at IS NULL`,
      [videoId, version],
    );
    return res.rows[0] ?? null;
  }

  async requireVersion(ref: VersionRef): Promise<VideoVersionRow> {
    const version = await this.findVersion(ref);
    if (!version) {
      throw new ProcessingError("video_deleted", "The video was deleted while it was processed", false);
    }
    return version;
  }

  async recordAttemptStart(
    params: VersionRef & {
      attemptId: string;
      jobId: string;
      pgBossJobId: string;
      queue: JobQueueName;
      workerId: string;
      attemptNumber: number;
      maxAttempts: number;
      priority: number;
      startAfter?: Date | undefined;
      stagingPrefix?: string | undefined;
    },
  ): Promise<void> {
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        `INSERT INTO jobs (id, video_id, version, queue, pg_boss_job_id, status, attempts,
           max_attempts, priority, staging_prefix, worker_id, started_at)
         VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, $8, $9, $10, now())
         ON CONFLICT (id) DO UPDATE SET
           status = 'active',
           progress = 0,
           pg_boss_job_id = COALESCE(jobs.pg_boss_job_id, EXCLUDED.pg_boss_job_id),
           attempts = GREATEST(jobs.attempts, EXCLUDED.attempts),
           worker_id = EXCLUDED.worker_id,
           staging_prefix = COALESCE(EXCLUDED.staging_prefix, jobs.staging_prefix),
           started_at = COALESCE(jobs.started_at, now())`,
        [
          params.jobId,
          params.videoId,
          params.version,
          params.queue,
          params.pgBossJobId,
          params.attemptNumber,
          params.maxAttempts,
          params.priority,
          params.stagingPrefix ?? null,
          params.workerId,
        ],
      );

      if (STAGE_PROGRESS[params.queue]) {
        const { videoId, version } = params;
        const started = await tx.query<{ old_status: string }>(
          `UPDATE video_versions ver
           SET status = 'processing', error_code = NULL, error_message = NULL
           FROM (SELECT id, status FROM video_versions
                 WHERE video_id = $1 AND version = $2 FOR UPDATE) old
           WHERE ver.id = old.id AND old.status <> 'ready'
           RETURNING old.status AS old_status`,
          [videoId, version],
        );
        await tx.query(
          `UPDATE videos SET status = 'processing', error_code = NULL, error_message = NULL
           WHERE id = $1 AND deleted_at IS NULL AND current_version_id IS NULL`,
          [videoId],
        );
        // Every stage and attempt comes through here, but processing starts only once.
        if (started.rows[0] && started.rows[0].old_status !== "processing") {
          await announceVideoEvent(tx, this.boss, "video.processing", { videoId, version });
        }
      }

      if (params.attemptNumber > 1 && params.startAfter) {
        await tx.query(
          `UPDATE job_attempts
           SET scheduled_delay_seconds = GREATEST(0, EXTRACT(EPOCH FROM ($3::timestamptz - finished_at)))
           WHERE job_id = $1 AND attempt_number = $2 AND finished_at IS NOT NULL`,
          [params.jobId, params.attemptNumber - 1, params.startAfter.toISOString()],
        );
      }
      await tx.query(
        `INSERT INTO job_attempts (id, job_id, attempt_number, worker_id, status, started_at)
         VALUES ($1, $2, $3, $4, 'active', now())`,
        [params.attemptId, params.jobId, params.attemptNumber, params.workerId],
      );
    });
  }

  /** Records the progress of one stage, and what it means for the video as a whole. */
  async updateJobProgress(
    job: VersionRef & { jobId: string },
    queue: JobQueueName,
    percent: number,
  ): Promise<void> {
    const clamped = Math.max(0, Math.min(100, percent));
    const stage = STAGE_PROGRESS[queue];
    const overall = stage ? stage[0] + ((stage[1] - stage[0]) * clamped) / 100 : null;
    await this.pool.query(
      `WITH job AS (
         UPDATE jobs SET progress = $2 WHERE id = $1
       ), version AS (
         UPDATE video_versions SET progress = GREATEST(progress, $5::integer)
         WHERE video_id = $3 AND version = $4 AND status = 'processing' AND $5::integer IS NOT NULL
       )
       UPDATE videos SET progress = GREATEST(progress, $5::integer)
       WHERE id = $3 AND status = 'processing' AND current_version_id IS NULL
         AND $5::integer IS NOT NULL`,
      [
        job.jobId,
        Math.round(clamped),
        job.videoId,
        job.version,
        overall === null ? null : Math.floor(overall),
      ],
    );
  }

  async recordAttemptSuccess(params: { attemptId: string; jobId: string }): Promise<void> {
    await this.pool.query(
      `WITH attempt AS (
         UPDATE job_attempts SET status = 'completed', finished_at = now() WHERE id = $1
       )
       UPDATE jobs SET status = 'completed', progress = 100, staging_prefix = NULL,
         error_code = NULL, error_message = NULL, completed_at = now()
       WHERE id = $2`,
      [params.attemptId, params.jobId],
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
      `WITH attempt AS (
         UPDATE job_attempts
         SET status = 'failed', error_code = $4, error_message = $5, finished_at = now()
         WHERE id = $1
       )
       UPDATE jobs SET status = $3::text, error_code = $4, error_message = $5,
         completed_at = CASE WHEN $3::text = 'failed' THEN now() END
       WHERE id = $2`,
      [
        params.attemptId,
        params.jobId,
        params.willRetry ? "retrying" : "failed",
        params.errorCode,
        params.errorMessage,
      ],
    );
  }

  /** Closes a job that had nothing left to do. */
  async recordSkipped(jobId: string): Promise<void> {
    await this.pool.query(
      `UPDATE jobs SET status = 'completed', staging_prefix = NULL, completed_at = now()
       WHERE id = $1`,
      [jobId],
    );
  }

  /**
   * Records a fetched source and queues its probe, both or neither. Returns false when the video
   * was deleted in the meantime.
   */
  async finishFetch(
    { videoId, version, sourceKey }: VersionRef & { sourceKey: string },
    file: { sizeBytes: number; contentType: string; priority: number },
  ): Promise<boolean> {
    return withTransaction(this.pool, async (tx) => {
      if (!(await lockVideo(tx, videoId))) return false;
      await tx.query(
        `UPDATE video_versions
         SET source_url = NULL, source_size_bytes = $3, source_content_type = $4
         WHERE video_id = $1 AND version = $2`,
        [videoId, version, file.sizeBytes, file.contentType.slice(0, 200)],
      );
      const { priority } = file;
      const data = { jobId: uuidv7(), videoId, version, sourceKey, priority };
      await enqueueJob(tx, this.boss, "probe", data, { priority });
      return true;
    });
  }

  async recordProbe({ videoId, version }: VersionRef, probe: ProbeResult): Promise<void> {
    await this.pool.query(
      `UPDATE video_versions
       SET duration_seconds = $3, width = $4, height = $5, fps = $6, has_audio = $7
       WHERE video_id = $1 AND version = $2`,
      [
        videoId,
        version,
        probe.durationSeconds,
        probe.width,
        probe.height,
        probe.fps,
        probe.hasAudio,
      ],
    );
    // While an older version is playing, the video keeps describing that one.
    await this.pool.query(
      `UPDATE videos SET duration_seconds = $2, width = $3, height = $4
       WHERE id = $1 AND current_version_id IS NULL`,
      [videoId, probe.durationSeconds, probe.width, probe.height],
    );
  }

  async recordCleanRenditions(
    { videoId, version }: VersionRef,
    renditionsPrefix: string,
    renditions: RenditionInput[],
    audioTracks: AudioInput[],
  ): Promise<void> {
    await this.pool.query(
      `WITH version AS (
         UPDATE video_versions
         SET renditions_prefix = $3, clean_renditions = $4::jsonb,
           clean_audio_tracks = $5::jsonb, encoding_plan = NULL
         WHERE video_id = $1 AND version = $2
         RETURNING id
       )
       DELETE FROM encoding_chunks WHERE video_version_id IN (SELECT id FROM version)`,
      [videoId, version, renditionsPrefix, JSON.stringify(renditions), JSON.stringify(audioTracks)],
    );
  }

  /** Stores how a source is split up, and asks for a helper for every chunk but one. */
  async startChunks(
    version: VideoVersionRow,
    plan: EncodingPlan,
    options: { chunkSeconds: number; priority: number },
  ): Promise<void> {
    const { id, video_id: videoId, version: number } = version;
    await withTransaction(this.pool, async (tx) => {
      await tx.query("UPDATE video_versions SET encoding_plan = $2::jsonb WHERE id = $1", [
        id,
        JSON.stringify(plan),
      ]);
      await tx.query(
        `INSERT INTO encoding_chunks (video_version_id, chunk_index)
         SELECT $1, generate_series(0, $2::integer - 1)`,
        [id, plan.chunks.length],
      );
      for (let helper = 1; helper < plan.chunks.length; helper += 1) {
        const data = { jobId: uuidv7(), videoId, version: number };
        await enqueueJob(tx, this.boss, "chunk", data, {
          priority: options.priority,
          durationSeconds: options.chunkSeconds,
        });
      }
    });
  }

  /** Forgets how a source was split up. */
  async discardChunks({ videoId, version }: VersionRef): Promise<void> {
    await this.pool.query(
      `WITH version AS (
         UPDATE video_versions SET encoding_plan = NULL
         WHERE video_id = $1 AND version = $2
         RETURNING id
       )
       DELETE FROM encoding_chunks WHERE video_version_id IN (SELECT id FROM version)`,
      [videoId, version],
    );
  }

  /** Reserves the first chunk that nobody works on and returns its index, or null. */
  async claimChunk({ versionId, claimId }: ChunkClaim): Promise<number | null> {
    const res = await this.pool.query<{ chunk_index: number }>(
      `UPDATE encoding_chunks SET claimed_by = $2, progress = 0,
         claimed_until = now() + make_interval(secs => $3)
       WHERE (video_version_id, chunk_index) = (
         SELECT video_version_id, chunk_index FROM encoding_chunks
         WHERE video_version_id = $1 AND NOT is_done
           AND (claimed_until IS NULL OR claimed_until < now())
         ORDER BY chunk_index
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING chunk_index`,
      [versionId, claimId, CHUNK_CLAIM_SECONDS],
    );
    return res.rows[0]?.chunk_index ?? null;
  }

  /** Keeps a chunk reserved while it is encoded. */
  async renewChunk({ versionId, claimId }: ChunkClaim, percent?: number): Promise<void> {
    await this.pool.query(
      `UPDATE encoding_chunks SET claimed_until = now() + make_interval(secs => $3),
         progress = COALESCE($4, progress)
       WHERE video_version_id = $1 AND claimed_by = $2 AND NOT is_done`,
      [versionId, claimId, CHUNK_CLAIM_SECONDS, percent ?? null],
    );
  }

  async finishChunk({ versionId, claimId }: ChunkClaim): Promise<void> {
    await this.pool.query(
      `UPDATE encoding_chunks SET is_done = true, progress = 100, claimed_until = NULL
       WHERE video_version_id = $1 AND claimed_by = $2`,
      [versionId, claimId],
    );
  }

  /** Lets another worker have a chunk that could not be encoded here. */
  async releaseChunk({ versionId, claimId }: ChunkClaim): Promise<void> {
    await this.pool.query(
      `UPDATE encoding_chunks SET claimed_by = NULL, claimed_until = NULL, progress = 0
       WHERE video_version_id = $1 AND claimed_by = $2 AND NOT is_done`,
      [versionId, claimId],
    );
  }

  async readChunkProgress(
    versionId: string,
  ): Promise<{ chunks: number; done: number; percent: number }> {
    const res = await this.pool.query<{ chunks: number; done: number; percent: number }>(
      `SELECT count(*)::int AS chunks, count(*) FILTER (WHERE is_done)::int AS done,
         COALESCE(avg(progress), 0)::float AS percent
       FROM encoding_chunks WHERE video_version_id = $1`,
      [versionId],
    );
    return res.rows[0]!;
  }

  async recordPoster(
    { videoId, version }: VersionRef,
    keys: { webp: string; jpeg: string },
  ): Promise<void> {
    await this.pool.query(
      `UPDATE video_versions SET poster_webp_key = $3, poster_jpeg_key = $4
       WHERE video_id = $1 AND version = $2`,
      [videoId, version, keys.webp, keys.jpeg],
    );
  }

  async recordPreviews({ videoId, version }: VersionRef, vttKey: string): Promise<void> {
    await this.pool.query(
      "UPDATE video_versions SET previews_key = $3 WHERE video_id = $1 AND version = $2",
      [videoId, version, vttKey],
    );
  }

  loadContentKeys(
    version: VideoVersionRow,
    params: { count: number; rotationSegments: number; masterKey: Buffer },
  ): Promise<Buffer[]> {
    return ensureContentKeys(this.pool, version, params);
  }

  /** Whether viewers can play some version of this video. */
  async isPlayable(videoId: string): Promise<boolean> {
    const res = await this.pool.query(
      "SELECT 1 FROM videos WHERE id = $1 AND current_version_id IS NOT NULL",
      [videoId],
    );
    return res.rows.length > 0;
  }

  /** The renditions the library wants, or null for all of them. */
  async findChosenRenditions(libraryId: string): Promise<RenditionName[] | null> {
    const res = await this.pool.query<{ encoding_ladder: RenditionName[] | null }>(
      "SELECT encoding_ladder FROM libraries WHERE id = $1",
      [libraryId],
    );
    return res.rows[0]?.encoding_ladder ?? null;
  }

  /** The library's own key rotation setting. 0 means the instance default applies. */
  async findKeyRotation(libraryId: string): Promise<number> {
    const res = await this.pool.query<{ key_rotation_segments: number }>(
      "SELECT key_rotation_segments FROM libraries WHERE id = $1",
      [libraryId],
    );
    return res.rows[0]?.key_rotation_segments ?? 0;
  }

  /**
   * Records the renditions of a version that are in the media bucket. A complete version becomes
   * the one viewers get, and sessions that already play an older version keep that. An incomplete
   * one does so only when viewers have nothing else: a playing video never loses quality.
   * Returns false when the video was deleted in the meantime.
   */
  async publishRenditions(
    { videoId, version }: VersionRef,
    packaged: {
      mediaPrefix: string;
      renditions: PackagedRendition[];
      /** Left out while they are not packaged yet. */
      audioTracks?: PackagedAudio[];
      isComplete: boolean;
    },
  ): Promise<boolean> {
    const { mediaPrefix, renditions, audioTracks, isComplete } = packaged;
    return withTransaction(this.pool, async (tx) => {
      const video = await lockVideo(tx, videoId);
      if (!video) return false;
      const res = await tx.query<VideoVersionRow>(
        `UPDATE video_versions
         SET media_prefix = $3, renditions = $4::jsonb,
           audio_tracks = COALESCE($6::jsonb, audio_tracks),
           status = CASE WHEN $5 THEN 'ready' ELSE status END,
           progress = CASE WHEN $5 THEN 100 ELSE progress END,
           error_code = CASE WHEN $5 THEN NULL ELSE error_code END,
           error_message = CASE WHEN $5 THEN NULL ELSE error_message END,
           ready_at = CASE WHEN $5 THEN now() ELSE ready_at END
         WHERE video_id = $1 AND version = $2
         RETURNING *`,
        [
          videoId,
          version,
          mediaPrefix,
          JSON.stringify(renditions),
          isComplete,
          audioTracks ? JSON.stringify(audioTracks) : null,
        ],
      );
      const row = res.rows[0];
      if (!row) return false;
      const isCurrent = video.current_version_id === row.id;
      if (isCurrent || (video.current_version_id && !isComplete)) return true;
      await tx.query(
        `UPDATE videos
         SET status = 'ready', progress = 100, current_version_id = $2, duration_seconds = $3,
           width = $4, height = $5, error_code = NULL, error_message = NULL
         WHERE id = $1`,
        [videoId, row.id, row.duration_seconds, row.width, row.height],
      );
      await announceVideoEvent(tx, this.boss, "video.ready", { videoId, version });
      return true;
    });
  }

  /** Records that a stage used up its attempts. Without a poster or seek previews a video still plays. */
  async markVideoFailed(
    params: VersionRef & {
      jobId?: string | undefined;
      queue: JobQueueName;
      errorCode: string;
      errorMessage: string;
    },
  ): Promise<void> {
    await withTransaction(this.pool, async (tx) => {
      const jobs = await tx.query<{ is_latest: boolean }>(
        `UPDATE jobs SET status = 'failed', staging_prefix = NULL, error_code = $2,
           error_message = $3, completed_at = COALESCE(completed_at, now())
         WHERE id = $1
         RETURNING NOT EXISTS (
           SELECT 1 FROM jobs newer
           WHERE newer.video_id = jobs.video_id AND newer.version = jobs.version
             AND newer.queue IN ('fetch', 'probe', 'transcode', 'package')
             AND newer.created_at > jobs.created_at
         ) AS is_latest`,
        [params.jobId ?? null, params.errorCode, params.errorMessage],
      );
      if (!STAGE_PROGRESS[params.queue]) return;
      // Someone may have started a retry before this message arrived. Then the video is fine.
      if (jobs.rows[0]?.is_latest === false) return;

      const failure = [params.errorCode, params.errorMessage];
      const failed = await tx.query(
        `UPDATE video_versions SET status = 'failed', error_code = $3, error_message = $4
         WHERE video_id = $1 AND version = $2 AND status NOT IN ('ready', 'failed')`,
        [params.videoId, params.version, ...failure],
      );
      await tx.query(
        `UPDATE videos SET status = 'failed', error_code = $2, error_message = $3
         WHERE id = $1 AND deleted_at IS NULL AND current_version_id IS NULL`,
        [params.videoId, ...failure],
      );
      if (failed.rowCount) await announceVideoEvent(tx, this.boss, "video.failed", params);
    });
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

  enqueueProcessingJob(
    queue: JobQueueName,
    data: Record<string, unknown>,
    options: EnqueueOptions = {},
  ): Promise<EnqueueResult> {
    return withTransaction(this.pool, (tx) => enqueueJob(tx, this.boss, queue, data, options));
  }

  /** Queues the package and image jobs of a version, both or neither. */
  async enqueuePackaging(params: Parameters<typeof enqueuePackaging>[2]): Promise<void> {
    await withTransaction(this.pool, (tx) => enqueuePackaging(tx, this.boss, params));
  }
}
