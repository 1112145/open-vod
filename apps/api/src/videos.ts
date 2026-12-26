import type { QueryExecutor } from "@open-vod/core";
import type { VideoRowWithRelations } from "./resources.js";

export interface VideoFilter {
  libraryId: string;
  id?: string | undefined;
  status?: string | undefined;
  /** A collection ID, or null for videos outside every collection. */
  collectionId?: string | null | undefined;
  externalId?: string | undefined;
  search?: string | undefined;
  /** ID of the last video of the previous page. */
  after?: string | undefined;
  limit?: number | undefined;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Reads videos that are not deleted, newest first, with everything their resource shows. */
export async function findVideos(
  db: QueryExecutor,
  filter: VideoFilter,
): Promise<VideoRowWithRelations[]> {
  const values: unknown[] = [filter.libraryId];
  const conditions = ["v.library_id = $1", "v.deleted_at IS NULL"];
  const param = (value: unknown): string => {
    values.push(value);
    return `$${values.length}`;
  };

  if (filter.id !== undefined) conditions.push(`v.id = ${param(filter.id)}`);
  if (filter.status !== undefined) conditions.push(`v.status = ${param(filter.status)}`);
  if (filter.externalId !== undefined) {
    conditions.push(`v.external_id = ${param(filter.externalId)}`);
  }
  if (filter.collectionId !== undefined) {
    conditions.push(
      filter.collectionId === null
        ? "v.collection_id IS NULL"
        : `v.collection_id = ${param(filter.collectionId)}`,
    );
  }
  if (filter.search !== undefined) {
    // Whole words in any order, or any part of the title while someone is still typing.
    const words = param(filter.search);
    const pattern = param(`%${escapeLikePattern(filter.search)}%`);
    conditions.push(
      `(v.search_vector @@ websearch_to_tsquery('simple', immutable_unaccent(${words}))
        OR lower(immutable_unaccent(v.title)) LIKE lower(immutable_unaccent(${pattern}))
        OR EXISTS (
          SELECT 1 FROM jsonb_each_text(v.titles) AS other
          WHERE to_tsvector('simple', immutable_unaccent(other.value))
              @@ websearch_to_tsquery('simple', immutable_unaccent(${words}))
            OR lower(immutable_unaccent(other.value)) LIKE lower(immutable_unaccent(${pattern}))
        ))`,
    );
  }
  if (filter.after !== undefined) {
    conditions.push(
      `(v.created_at, v.id) < (SELECT created_at, id FROM videos WHERE id = ${param(filter.after)})`,
    );
  }

  const limit = filter.limit !== undefined ? `LIMIT ${param(filter.limit)}` : "";
  const res = await db.query<VideoRowWithRelations & { search_vector?: unknown }>(
    `SELECT v.*, l.slug AS library_slug,
       cv.version_row AS current_version,
       lv.version_row AS latest_version,
       u.upload_row AS open_upload,
       captions.tracks AS captions
     FROM videos v
     JOIN libraries l ON l.id = v.library_id
     LEFT JOIN LATERAL (
       SELECT to_jsonb(x) AS version_row FROM video_versions x WHERE x.id = v.current_version_id
     ) cv ON true
     LEFT JOIN LATERAL (
       SELECT to_jsonb(x) AS version_row FROM video_versions x
       WHERE x.video_id = v.id ORDER BY x.version DESC LIMIT 1
     ) lv ON true
     LEFT JOIN LATERAL (
       SELECT to_jsonb(x) AS upload_row FROM uploads x
       WHERE x.video_id = v.id AND x.status = 'open' LIMIT 1
     ) u ON true
     CROSS JOIN LATERAL (
       SELECT COALESCE(
         jsonb_agg(jsonb_build_object('language', x.language, 'label', x.label) ORDER BY x.language),
         '[]'::jsonb
       ) AS tracks
       FROM video_captions x WHERE x.video_id = v.id
     ) captions
     WHERE ${conditions.join(" AND ")}
     ORDER BY v.created_at DESC, v.id DESC
     ${limit}`,
    values,
  );

  // Rows nested as JSON carry their timestamps as strings.
  const toDate = (value: unknown): Date | null => (value ? new Date(value as string) : null);
  return res.rows.map((row) => ({
    ...row,
    current_version: row.current_version && {
      ...row.current_version,
      created_at: toDate(row.current_version.created_at)!,
      ready_at: toDate(row.current_version.ready_at),
    },
    latest_version: row.latest_version && {
      ...row.latest_version,
      created_at: toDate(row.latest_version.created_at)!,
      ready_at: toDate(row.latest_version.ready_at),
    },
    open_upload: row.open_upload && {
      ...row.open_upload,
      created_at: toDate(row.open_upload.created_at)!,
      updated_at: toDate(row.open_upload.updated_at)!,
    },
  }));
}

export async function findVideo(
  db: QueryExecutor,
  libraryId: string,
  id: string,
): Promise<VideoRowWithRelations | null> {
  const [video] = await findVideos(db, { libraryId, id });
  return video ?? null;
}

/** Counts the videos of a library that are not deleted, and adds up their source files. */
export async function readLibraryUsage(
  db: QueryExecutor,
  libraryId: string,
): Promise<{ videos: number; sourceBytes: number }> {
  // Versions made by repackaging share the source file of an older one.
  const res = await db.query<{ videos: string; source_bytes: string }>(
    `SELECT
       (SELECT count(*) FROM videos WHERE library_id = $1 AND deleted_at IS NULL) AS videos,
       (SELECT COALESCE(sum(size), 0) FROM (
          SELECT max(x.source_size_bytes) AS size
          FROM video_versions x JOIN videos v ON v.id = x.video_id
          WHERE x.library_id = $1 AND v.deleted_at IS NULL
          GROUP BY x.source_key
        ) sources) AS source_bytes`,
    [libraryId],
  );
  const row = res.rows[0]!;
  return { videos: Number(row.videos), sourceBytes: Number(row.source_bytes) };
}

/** Puts a video back to the state it had before its upload was opened. */
export async function restoreStatusWithoutUpload(
  tx: QueryExecutor,
  videoId: string,
): Promise<void> {
  await tx.query(
    `UPDATE videos v SET
       status = CASE
         WHEN v.current_version_id IS NOT NULL THEN 'ready'
         WHEN latest.status = 'failed' THEN 'failed'
         ELSE 'created'
       END,
       error_code = CASE WHEN v.current_version_id IS NULL THEN latest.error_code END,
       error_message = CASE WHEN v.current_version_id IS NULL THEN latest.error_message END
     FROM (SELECT 1) AS one
     LEFT JOIN LATERAL (
       SELECT status, error_code, error_message FROM video_versions
       WHERE video_id = $1 ORDER BY version DESC LIMIT 1
     ) latest ON true
     WHERE v.id = $1`,
    [videoId],
  );
}
