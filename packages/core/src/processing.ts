import type { QueryExecutor } from "./db/client.js";
import type { JobRow, UploadRow, VideoRow, VideoVersionRow } from "./db/types.js";
import { uuidv7 } from "./id.js";
import { JOB_PRIORITIES, renditionsTargetPrefix } from "./jobs.js";
import { enqueueJob, type JobSender } from "./queue.js";
import type { AudioInput, RenditionInput } from "./schemas.js";
import { announceVideoEvent } from "./webhooks.js";

export type ProcessingStateErrorCode =
  | "video_processing"
  | "upload_in_progress"
  | "nothing_to_retry"
  | "nothing_to_repackage";

/** The video is in a state that does not allow what was asked. */
export class ProcessingStateError extends Error {
  constructor(
    readonly code: ProcessingStateErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ProcessingStateError";
  }
}

/** Locks a video that is not deleted, so changes to it happen one after another. */
export async function lockVideo(
  tx: QueryExecutor,
  videoId: string,
  libraryId?: string,
): Promise<VideoRow | null> {
  const res = await tx.query<VideoRow>(
    `SELECT * FROM videos
     WHERE id = $1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR library_id = $2::uuid)
     FOR UPDATE`,
    [videoId, libraryId ?? null],
  );
  return res.rows[0] ?? null;
}

export async function findLatestVersion(
  db: QueryExecutor,
  videoId: string,
): Promise<VideoVersionRow | null> {
  const res = await db.query<VideoVersionRow>(
    "SELECT * FROM video_versions WHERE video_id = $1 ORDER BY version DESC LIMIT 1",
    [videoId],
  );
  return res.rows[0] ?? null;
}

/** Refuses to start new work while a version is being processed or a new source is coming in. */
export async function assertVideoIdle(tx: QueryExecutor, video: VideoRow): Promise<void> {
  const res = await tx.query<{ processing: boolean; uploading: boolean }>(
    `SELECT
       EXISTS (SELECT 1 FROM video_versions
               WHERE video_id = $1 AND status IN ('uploaded', 'processing')) AS processing,
       EXISTS (SELECT 1 FROM uploads WHERE video_id = $1 AND status = 'open') AS uploading`,
    [video.id],
  );
  const state = res.rows[0]!;
  if (state.processing) {
    throw new ProcessingStateError(
      "video_processing",
      "This video is being processed. Wait until it is ready or has failed",
    );
  }
  if (state.uploading) {
    throw new ProcessingStateError(
      "upload_in_progress",
      "This video already has an open upload. Finish or abort it first",
    );
  }
}

async function insertVersion(
  tx: QueryExecutor,
  boss: JobSender,
  video: VideoRow,
  values: Partial<
    Pick<
      VideoVersionRow,
      | "source_key"
      | "source_url"
      | "source_size_bytes"
      | "source_content_type"
      | "renditions_prefix"
      | "duration_seconds"
      | "width"
      | "height"
      | "fps"
      | "has_audio"
    >
  > & { status: "uploaded" | "processing"; clean_renditions?: RenditionInput[]; clean_audio_tracks?: AudioInput[] },
): Promise<VideoVersionRow> {
  const version = video.latest_version_number + 1;
  const res = await tx.query<VideoVersionRow>(
    `INSERT INTO video_versions
       (id, library_id, video_id, version, status, source_key, source_size_bytes,
        source_content_type, renditions_prefix, clean_renditions, duration_seconds, width, height,
        fps, has_audio, source_url, clean_audio_tracks)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15, $16, $17::jsonb)
     RETURNING *`,
    [
      uuidv7(),
      video.library_id,
      video.id,
      version,
      values.status,
      values.source_key ?? null,
      values.source_size_bytes ?? null,
      values.source_content_type ?? null,
      values.renditions_prefix ?? renditionsTargetPrefix(video.id, version),
      JSON.stringify(values.clean_renditions ?? []),
      values.duration_seconds ?? null,
      values.width ?? null,
      values.height ?? null,
      values.fps ?? null,
      values.has_audio ?? null,
      values.source_url ?? null,
      JSON.stringify(values.clean_audio_tracks ?? []),
    ],
  );
  // A video that viewers can already play stays "ready" while its next version is made.
  await tx.query(
    `UPDATE videos SET
       latest_version_number = $2,
       status = CASE WHEN current_version_id IS NULL THEN $3 ELSE status END,
       progress = CASE WHEN current_version_id IS NULL THEN 0 ELSE progress END,
       error_code = NULL,
       error_message = NULL
     WHERE id = $1`,
    [video.id, version, values.status],
  );
  await announceVideoEvent(tx, boss, `video.${values.status}`, { videoId: video.id, version });
  return res.rows[0]!;
}

/** Records the uploaded source as the next version and queues its processing. */
export async function startVersionFromUpload(
  tx: QueryExecutor,
  boss: JobSender,
  params: { video: VideoRow; upload: UploadRow; priority?: number | undefined },
): Promise<VideoVersionRow> {
  const { video, upload } = params;
  const priority = params.priority ?? JOB_PRIORITIES.normal;
  const version = await insertVersion(tx, boss, video, {
    status: "uploaded",
    source_key: upload.object_key,
    source_size_bytes: upload.file_size_bytes,
    source_content_type: upload.content_type,
  });
  await tx.query(
    `UPDATE uploads SET status = 'completed', completed_at = now(), last_activity_at = now(),
       video_version_id = $2
     WHERE id = $1`,
    [upload.id, version.id],
  );
  await enqueueJob(
    tx,
    boss,
    "probe",
    {
      jobId: uuidv7(),
      videoId: video.id,
      version: version.version,
      sourceKey: upload.object_key,
      priority,
    },
    { priority },
  );
  return version;
}

/** The size of a file that has to be fetched is unknown, so its job gets a day. */
const FETCH_EXPIRE_SECONDS = 24 * 3600;

async function enqueueFetch(
  tx: QueryExecutor,
  boss: JobSender,
  version: VideoVersionRow,
  options: { priority: number; restart?: boolean },
): Promise<void> {
  await enqueueJob(
    tx,
    boss,
    "fetch",
    {
      jobId: uuidv7(),
      videoId: version.video_id,
      version: version.version,
      sourceKey: version.source_key,
      priority: options.priority,
    },
    { ...options, expireInSeconds: FETCH_EXPIRE_SECONDS },
  );
}

/** Makes the next version from a file on another server, which a worker fetches first. */
export async function startVersionFromUrl(
  tx: QueryExecutor,
  boss: JobSender,
  params: { video: VideoRow; url: string; priority: number },
): Promise<VideoVersionRow> {
  const { video, url, priority } = params;
  await assertVideoIdle(tx, video);
  const version = await insertVersion(tx, boss, video, {
    status: "processing",
    source_key: `sources/${video.id}/${uuidv7()}`,
    source_url: url,
  });
  await enqueueFetch(tx, boss, version, { priority });
  return version;
}

/** Queues packaging, the poster and the seek previews of a version whose clean renditions are in storage. */
export async function enqueuePackaging(
  db: QueryExecutor,
  boss: JobSender,
  params: {
    videoId: string;
    version: number;
    renditions: RenditionInput[];
    audioTracks: AudioInput[];
    durationSeconds?: number | undefined;
    priority: number;
  },
): Promise<void> {
  const { videoId, version, renditions, audioTracks, durationSeconds, priority } = params;
  const [smallest, ...larger] = [...renditions].sort((a, b) => a.width * a.height - b.width * b.height);
  const best = larger.at(-1) ?? smallest!;
  await enqueueJob(
    db,
    boss,
    "package",
    { jobId: uuidv7(), videoId, version, renditions, audioTracks, durationSeconds },
    { priority, durationSeconds },
  );
  // Higher priority than its siblings: a poster takes a second and makes the video list useful.
  await enqueueJob(
    db,
    boss,
    "image",
    { jobId: uuidv7(), videoId, version, sourceKey: best.key, durationSeconds },
    { priority: priority + 1 },
  );
  if (!durationSeconds) return;
  const { key: sourceKey, width, height } = smallest!;
  await enqueueJob(
    db,
    boss,
    "sprite",
    { jobId: uuidv7(), videoId, version, sourceKey, width, height, durationSeconds },
    { priority },
  );
}

/** Builds a new version from the stored clean renditions, without encoding anything again. */
export async function repackageVideo(
  tx: QueryExecutor,
  boss: JobSender,
  video: VideoRow,
  priority: number = JOB_PRIORITIES.reprocess,
): Promise<VideoVersionRow> {
  await assertVideoIdle(tx, video);
  const res = await tx.query<VideoVersionRow>(
    `SELECT * FROM video_versions
     WHERE video_id = $1 AND clean_renditions <> '[]'::jsonb
     ORDER BY (id = $2) DESC, version DESC
     LIMIT 1`,
    [video.id, video.current_version_id],
  );
  const source = res.rows[0];
  if (!source) {
    throw new ProcessingStateError(
      "nothing_to_repackage",
      "This video has no clean renditions yet. Upload a source file first",
    );
  }
  const version = await insertVersion(tx, boss, video, {
    status: "processing",
    source_key: source.source_key,
    source_size_bytes: source.source_size_bytes,
    source_content_type: source.source_content_type,
    renditions_prefix: source.renditions_prefix,
    clean_renditions: source.clean_renditions,
    clean_audio_tracks: source.clean_audio_tracks,
    duration_seconds: source.duration_seconds,
    width: source.width,
    height: source.height,
    fps: source.fps,
    has_audio: source.has_audio,
  });
  await enqueuePackaging(tx, boss, {
    videoId: video.id,
    version: version.version,
    renditions: source.clean_renditions,
    audioTracks: source.clean_audio_tracks,
    durationSeconds: source.duration_seconds ?? undefined,
    priority,
  });
  return version;
}

/** Runs the stage that failed again, keeping the work of the stages before it. */
export async function retryProcessing(
  tx: QueryExecutor,
  boss: JobSender,
  video: VideoRow,
  priority: number = JOB_PRIORITIES.interactive,
): Promise<VideoVersionRow> {
  await assertVideoIdle(tx, video);
  const version = await findLatestVersion(tx, video.id);
  if (!version || version.status !== "failed" || !version.source_key) {
    throw new ProcessingStateError(
      "nothing_to_retry",
      video.error_code === "upload_expired"
        ? "The upload never finished. Upload the file again"
        : "Processing of this video has not failed",
    );
  }

  const failed = await tx.query<Pick<JobRow, "queue">>(
    `SELECT queue FROM jobs
     WHERE video_id = $1 AND version = $2 AND status = 'failed' AND queue NOT IN ('chunk', 'image', 'sprite')
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [video.id, version.version],
  );
  const stage = failed.rows[0]?.queue ?? "probe";

  await tx.query(
    `UPDATE video_versions SET status = 'processing', progress = 0, error_code = NULL, error_message = NULL
     WHERE id = $1`,
    [version.id],
  );
  await tx.query(
    `UPDATE videos SET
       status = CASE WHEN current_version_id IS NULL THEN 'processing' ELSE status END,
       progress = CASE WHEN current_version_id IS NULL THEN 0 ELSE progress END,
       error_code = NULL,
       error_message = NULL
     WHERE id = $1`,
    [video.id],
  );
  await announceVideoEvent(tx, boss, "video.processing", {
    videoId: video.id,
    version: version.version,
  });

  if (stage === "fetch") {
    await enqueueFetch(tx, boss, version, { priority, restart: true });
  } else if (stage === "package" && version.clean_renditions.length > 0) {
    await enqueuePackaging(tx, boss, {
      videoId: video.id,
      version: version.version,
      renditions: version.clean_renditions,
      audioTracks: version.clean_audio_tracks,
      durationSeconds: version.duration_seconds ?? undefined,
      priority,
    });
  } else {
    // Probing is quick and records everything the transcode stage needs, so start there.
    await enqueueJob(
      tx,
      boss,
      "probe",
      {
        jobId: uuidv7(),
        videoId: video.id,
        version: version.version,
        sourceKey: version.source_key,
        priority,
      },
      { priority, restart: true },
    );
  }
  return (await findLatestVersion(tx, video.id))!;
}
