import {
  assertVideoIdle,
  expectedPartSize,
  JOB_PRIORITIES,
  type LibraryRow,
  lockVideo,
  planParts,
  type QueryExecutor,
  startVersionFromUpload,
  uploadTailPrefix,
  type UploadedPart,
  type UploadRow,
  uuidv7,
  withTransaction,
} from "@open-vod/core";
import { ApiError, notFound } from "./http.js";
import type { ApiServices } from "./services.js";
import { restoreStatusWithoutUpload } from "./videos.js";

export type UploadPriority = "interactive" | "normal" | "bulk";

const unquote = (etag: string): string => etag.replace(/^"|"$/g, "");

export function isNoSuchUpload(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === "NoSuchUpload" || name === "NotFound" || name === "NoSuchKey";
}

export async function findUpload(
  db: QueryExecutor,
  library: LibraryRow,
  id: string,
): Promise<UploadRow> {
  const res = await db.query<UploadRow>(
    "SELECT * FROM uploads WHERE id = $1 AND library_id = $2",
    [id, library.id],
  );
  const upload = res.rows[0];
  if (!upload) throw notFound("upload");
  return upload;
}

export function assertOpen(upload: UploadRow): void {
  if (upload.status !== "open") {
    throw new ApiError(409, "upload_not_open", `This upload is already ${upload.status}`);
  }
}

/** Opens the upload of a source file for a video that is not busy. */
export async function openUpload(
  { env, pool, storage }: ApiServices,
  library: LibraryRow,
  videoId: string,
  file: { filename: string; fileSize: number; contentType?: string | undefined },
): Promise<UploadRow> {
  assertFileSize(env, file.fileSize);
  return withTransaction(pool, async (tx) => {
    const video = await lockVideo(tx, videoId, library.id);
    if (!video) throw notFound("video");
    await assertVideoIdle(tx, video);

    const uploadId = uuidv7();
    const objectKey = `sources/${videoId}/${uploadId}`;
    const contentType = file.contentType || "application/octet-stream";
    const { partSizeBytes, partCount } = planParts(file.fileSize);
    const multipart = await storage.createMultipartUpload("private", objectKey, { contentType });
    const res = await tx.query<UploadRow>(
      `INSERT INTO uploads (id, library_id, video_id, s3_upload_id, object_key, filename,
         content_type, file_size_bytes, part_size_bytes, part_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        uploadId,
        library.id,
        videoId,
        multipart.uploadId,
        objectKey,
        file.filename,
        contentType,
        file.fileSize,
        partSizeBytes,
        partCount,
      ],
    );
    await tx.query(
      `UPDATE videos SET
         status = CASE WHEN current_version_id IS NULL THEN 'uploading' ELSE status END,
         progress = CASE WHEN current_version_id IS NULL THEN 0 ELSE progress END,
         error_code = NULL,
         error_message = NULL
       WHERE id = $1`,
      [videoId],
    );
    return res.rows[0]!;
  });
}

export function assertFileSize(env: ApiServices["env"], fileSize: number): void {
  if (fileSize > env.MAX_UPLOAD_SIZE) {
    throw new ApiError(
      413,
      "file_too_large",
      `The file is larger than the limit of ${env.MAX_UPLOAD_SIZE} bytes`,
    );
  }
}

/** Puts the parts together and starts processing. Asking twice is fine. */
export async function finishUpload(
  { pool, boss, storage }: ApiServices,
  library: LibraryRow,
  upload: UploadRow,
  options: {
    /** What the client believes to have uploaded. */
    parts?: readonly { partNumber: number; etag: string }[] | undefined;
    priority: UploadPriority;
  },
): Promise<void> {
  // A client may not have seen the first answer.
  if (upload.status === "completed") return;
  assertOpen(upload);

  let stored: UploadedPart[] | null;
  try {
    stored = await storage.listParts("private", upload.object_key, upload.s3_upload_id);
  } catch (error) {
    if (!isNoSuchUpload(error)) throw error;
    // Storage finished the upload during an earlier request that failed before it was recorded.
    const object = await storage.headObject("private", upload.object_key);
    if (object?.contentLength !== Number(upload.file_size_bytes)) throw error;
    stored = null;
  }

  if (stored) {
    const plan = {
      partSizeBytes: upload.part_size_bytes,
      partCount: upload.part_count,
    };
    const byNumber = new Map(stored.map((part) => [part.partNumber, part]));
    const claimed = options.parts && new Map(options.parts.map((p) => [p.partNumber, p.etag]));
    const missing: number[] = [];
    const parts: UploadedPart[] = [];
    for (let partNumber = 1; partNumber <= plan.partCount; partNumber += 1) {
      const part = byNumber.get(partNumber);
      const etag = claimed?.get(partNumber);
      const isComplete =
        part !== undefined &&
        part.size === expectedPartSize(partNumber, plan, Number(upload.file_size_bytes)) &&
        (!claimed || (etag !== undefined && unquote(etag) === unquote(part.etag)));
      if (isComplete) parts.push(part);
      else missing.push(partNumber);
    }
    if (missing.length > 0) {
      const shown = missing.slice(0, 20).join(", ");
      throw new ApiError(
        409,
        "upload_incomplete",
        `Missing or incomplete parts: ${shown}${missing.length > 20 ? ` and ${missing.length - 20} more` : ""}`,
      );
    }
    await storage.completeMultipartUpload(
      "private",
      upload.object_key,
      upload.s3_upload_id,
      parts,
    );
  }

  await withTransaction(pool, async (tx) => {
    const video = await lockVideo(tx, upload.video_id, library.id);
    if (!video) throw notFound("video");
    const current = await tx.query<UploadRow>(
      "SELECT * FROM uploads WHERE id = $1 AND status = 'open' FOR UPDATE",
      [upload.id],
    );
    const open = current.rows[0];
    if (!open) return; // A parallel request got here first.
    const priority = JOB_PRIORITIES[options.priority];
    await startVersionFromUpload(tx, boss, { video, upload: open, priority });
  });
}

/** Throws away what an upload has received so far. Asking twice is fine. */
export async function cancelUpload(
  { pool, storage }: ApiServices,
  library: LibraryRow,
  upload: UploadRow,
): Promise<void> {
  if (upload.status === "aborted") return;
  assertOpen(upload);
  await storage
    .abortMultipartUpload("private", upload.object_key, upload.s3_upload_id)
    .catch((error: unknown) => {
      if (!isNoSuchUpload(error)) throw error;
    });
  await storage.deletePrefix("private", uploadTailPrefix(upload));
  await withTransaction(pool, async (tx) => {
    const video = await lockVideo(tx, upload.video_id, library.id);
    const res = await tx.query(
      "UPDATE uploads SET status = 'aborted', aborted_at = now() WHERE id = $1 AND status = 'open'",
      [upload.id],
    );
    if (video && res.rowCount) await restoreStatusWithoutUpload(tx, video.id);
  });
}
