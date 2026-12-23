import { createHmac, randomBytes } from "node:crypto";
import { unwrapKey, wrapKey } from "./crypto.js";
import type { QueryExecutor } from "./db/client.js";
import type { ContentKeyRow, VideoVersionRow } from "./db/types.js";
import { uuidv7 } from "./id.js";

/** Binds a wrapped key to its row, so wrapped keys cannot be swapped between videos. */
export function contentKeyAad(contentKeyId: string): string {
  return `content_key:${contentKeyId}`;
}

/** How many keys a playlist of `segmentCount` segments uses. 0 means one key for everything. */
export function countContentKeys(segmentCount: number, rotationSegments: number): number {
  return rotationSegments > 0 ? Math.max(1, Math.ceil(segmentCount / rotationSegments)) : 1;
}

/**
 * Returns the content keys of a version, creating the missing ones. Keys are stored before any
 * segment is encrypted, and a retried or duplicated job gets the same keys back.
 */
export async function ensureContentKeys(
  db: QueryExecutor,
  version: Pick<VideoVersionRow, "id" | "video_id" | "library_id">,
  params: { count: number; rotationSegments: number; masterKey: Buffer },
): Promise<Buffer[]> {
  for (let index = 0; index < params.count; index += 1) {
    const id = uuidv7();
    await db.query(
      `INSERT INTO content_keys
         (id, library_id, video_id, video_version_id, key_index, segment_start, segment_end, wrapped_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (video_version_id, key_index) DO NOTHING`,
      [
        id,
        version.library_id,
        version.video_id,
        version.id,
        index,
        index * params.rotationSegments,
        params.rotationSegments > 0 ? (index + 1) * params.rotationSegments - 1 : null,
        wrapKey(randomBytes(16), contentKeyAad(id), params.masterKey),
      ],
    );
  }
  const res = await db.query<ContentKeyRow>(
    "SELECT * FROM content_keys WHERE video_version_id = $1 AND key_index < $2 ORDER BY key_index",
    [version.id, params.count],
  );
  return res.rows.map((row) =>
    unwrapKey(row.wrapped_key, contentKeyAad(row.id), params.masterKey),
  );
}

/**
 * The IV of one key in one rendition. It is derived instead of random, so packaging the same
 * rendition again gives the same bytes, and it never repeats for a key across renditions.
 */
export function deriveSegmentIv(contentKey: Buffer, renditionName: string, keyIndex: number): Buffer {
  return createHmac("sha256", contentKey)
    .update(`iv:${renditionName}:${keyIndex}`)
    .digest()
    .subarray(0, 16);
}
