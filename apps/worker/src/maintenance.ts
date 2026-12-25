import {
  announceVideoEvent,
  type AppEnv,
  type CdnClient,
  type JobSender,
  lockVideo,
  MAX_PURGE_FOLDERS,
  type ObjectStorage,
  type PurgeFolders,
  type StorageBucket,
  type UploadRow,
  withTransaction,
  uploadTailPrefix,
} from "@open-vod/core";
import type { Pool } from "pg";

const BATCH_SIZE = 100;
/** Playback sessions say who watched what, so a leaked recording can be traced for a while. */
const PLAYBACK_SESSION_RETENTION = "90 days";
const USER_SESSION_RETENTION = "30 days";
const WEBHOOK_DELIVERY_RETENTION = "30 days";

export interface MaintenanceDeps {
  env: Pick<AppEnv, "UPLOAD_EXPIRES_AFTER" | "DELETED_VIDEO_RETENTION" | "AUDIT_LOG_RETENTION">;
  pool: Pool;
  boss: JobSender;
  storage: ObjectStorage;
  cdn: Pick<CdnClient, "resolveUrl">;
  /** Null when copies at the CDN can only wait for their end. */
  purgeCdn: PurgeFolders | null;
}

export interface MaintenanceReport extends Record<string, unknown> {
  expiredUploads: number;
  purgedVideos: number;
}

/** Works through items one by one. One that fails is reported and tried again at the next run. */
async function forEachSafely<T extends { id: string }>(
  what: string,
  items: readonly T[],
  fn: (item: T) => Promise<void>,
): Promise<number> {
  let done = 0;
  for (const item of items) {
    try {
      await fn(item);
      done += 1;
    } catch (error) {
      console.error(`Maintenance: could not ${what} ${item.id}:`, error);
    }
  }
  return done;
}

function isMissing(error: unknown): boolean {
  return (
    (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode === 404
  );
}

async function expireUploads({ env, pool, boss, storage }: MaintenanceDeps): Promise<number> {
  const res = await pool.query<UploadRow>(
    `SELECT * FROM uploads
     WHERE status = 'open' AND last_activity_at <= now() - make_interval(secs => $1)
     ORDER BY last_activity_at LIMIT $2`,
    [env.UPLOAD_EXPIRES_AFTER, BATCH_SIZE],
  );
  return forEachSafely("expire upload", res.rows, async (upload) => {
    await storage
      .abortMultipartUpload("private", upload.object_key, upload.s3_upload_id)
      .catch((error: unknown) => {
        if (!isMissing(error)) throw error;
      });
    await storage.deletePrefix("private", uploadTailPrefix(upload));
    await withTransaction(pool, async (tx) => {
      await lockVideo(tx, upload.video_id);
      const updated = await tx.query(
        "UPDATE uploads SET status = 'expired', aborted_at = now() WHERE id = $1 AND status = 'open'",
        [upload.id],
      );
      if (updated.rowCount === 0) return;
      const failed = await tx.query(
        `UPDATE videos SET status = 'failed', error_code = 'upload_expired',
           error_message = 'The upload was not finished in time. Upload the file again'
         WHERE id = $1 AND deleted_at IS NULL AND current_version_id IS NULL`,
        [upload.video_id],
      );
      if (failed.rowCount) {
        await announceVideoEvent(tx, boss, "video.failed", { videoId: upload.video_id });
      }
    });
  });
}

/** Every prefix that holds files of a video. */
function storagePrefixes(videoId: string): [StorageBucket, string][] {
  return [
    ["private", `sources/${videoId}/`],
    ["private", `renditions/${videoId}/`],
    ["private", `_tmp/transcode/${videoId}/`],
    ["media", `videos/${videoId}/`],
    ["media", `images/${videoId}/`],
    ["media", `_tmp/package/${videoId}/`],
    ["media", `_tmp/image/${videoId}/`],
    ["media", `_tmp/sprite/${videoId}/`],
  ];
}

async function purgeDeletedVideos({
  env,
  pool,
  storage,
  purgeCdn,
}: MaintenanceDeps): Promise<number> {
  const res = await pool.query<{ id: string }>(
    `SELECT id FROM videos
     WHERE deleted_at <= now() - make_interval(secs => $1) AND purged_at IS NULL
     ORDER BY deleted_at LIMIT $2`,
    [env.DELETED_VIDEO_RETENTION, BATCH_SIZE],
  );
  return forEachSafely("purge video", res.rows, async ({ id }) => {
    for (const [bucket, prefix] of storagePrefixes(id)) {
      await storage.deletePrefix(bucket, prefix);
    }
    await pool.query("DELETE FROM content_keys WHERE video_id = $1", [id]);
    await pool.query("UPDATE videos SET purged_at = now(), cdn_purge_due = $2 WHERE id = $1", [
      id,
      purgeCdn !== null,
    ]);
  });
}

/** Tries again at the next run when the CDN does not answer. */
async function purgeCdnCopies({ pool, cdn, purgeCdn }: MaintenanceDeps): Promise<void> {
  if (!purgeCdn) return;
  const perVideo = ["videos", "images"];
  for (;;) {
    const { rows } = await pool.query<{ id: string }>(
      "SELECT id FROM videos WHERE cdn_purge_due ORDER BY purged_at LIMIT $1",
      [Math.floor(MAX_PURGE_FOLDERS / perVideo.length)],
    );
    if (rows.length === 0) return;
    const folders = rows.flatMap(({ id }) =>
      perVideo.map((folder) => `${cdn.resolveUrl(`${folder}/${id}`)}/`),
    );
    try {
      await purgeCdn(folders);
    } catch (error) {
      console.error(`Maintenance: could not purge ${rows.length} videos from the CDN:`, error);
      return;
    }
    await pool.query("UPDATE videos SET cdn_purge_due = false WHERE id = ANY($1)", [
      rows.map(({ id }) => id),
    ]);
  }
}

async function deleteOldRows({ env, pool }: MaintenanceDeps): Promise<void> {
  await pool.query(
    "DELETE FROM playback_sessions WHERE expires_at < now() - $1::interval",
    [PLAYBACK_SESSION_RETENTION],
  );
  await pool.query(
    `DELETE FROM user_sessions
     WHERE expires_at < now() - $1::interval OR revoked_at < now() - $1::interval`,
    [USER_SESSION_RETENTION],
  );
  await pool.query(
    "DELETE FROM audit_log WHERE created_at < now() - make_interval(secs => $1)",
    [env.AUDIT_LOG_RETENTION],
  );
  await pool.query("DELETE FROM webhook_deliveries WHERE created_at < now() - $1::interval", [
    WEBHOOK_DELIVERY_RETENTION,
  ]);
  await pool.query(
    `DELETE FROM sign_in_throttles
     WHERE window_started_at < now() - interval '1 day' AND COALESCE(locked_until, now()) <= now()`,
  );
}

/** Housekeeping: expires abandoned uploads, purges deleted videos and drops old records. */
export async function runMaintenance(deps: MaintenanceDeps): Promise<MaintenanceReport> {
  const expiredUploads = await expireUploads(deps);
  const purgedVideos = await purgeDeletedVideos(deps);
  await purgeCdnCopies(deps);
  await deleteOldRows(deps);
  return { expiredUploads, purgedVideos };
}
