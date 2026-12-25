import {
  type AppEnv,
  createSessionKey,
  generateToken,
  hashToken,
  listCaptions,
  type LibraryRow,
  type PlaybackSessionRow,
  type QueryExecutor,
  uuidv7,
  withTransaction,
  type VideoRow,
  type VideoVersionRow,
} from "@open-vod/core";
import type { CaptionTrack, PlaybackSession } from "@open-vod/sdk";
import { ApiError } from "./http.js";
import type { ApiServices } from "./services.js";

export interface NewPlaybackSession {
  library: LibraryRow;
  videoId: string;
  viewerId: string;
  watermark: string | null;
  expiresAt: Date;
  origin: string | null;
  /** Whether the player will report that it is still open. */
  heartbeat: boolean;
  isPreview: boolean;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface CreatedPlaybackSession {
  row: PlaybackSessionRow;
  token: string;
  /** In strict mode: what the player needs to unwrap keys. */
  keySecret: string | null;
  video: VideoRow;
  version: VideoVersionRow;
  captions: CaptionTrack[];
}

/** Finds the version viewers get, or explains why the video cannot be played now. */
export async function requirePlayableVideo(
  db: QueryExecutor,
  libraryId: string,
  videoId: string,
): Promise<{ video: VideoRow; version: VideoVersionRow }> {
  const videos = await db.query<VideoRow>(
    "SELECT * FROM videos WHERE id = $1 AND library_id = $2 AND deleted_at IS NULL",
    [videoId, libraryId],
  );
  const video = videos.rows[0];
  if (!video) {
    throw new ApiError(404, "video_not_found", "This video does not exist");
  }
  if (!video.current_version_id) {
    throw new ApiError(
      409,
      video.status === "failed" ? "video_failed" : "video_not_ready",
      video.status === "failed"
        ? "This video could not be processed"
        : "This video is still being processed",
    );
  }
  const versions = await db.query<VideoVersionRow>("SELECT * FROM video_versions WHERE id = $1", [
    video.current_version_id,
  ]);
  return { video, version: versions.rows[0]! };
}

/** How often the web player reports that it is still open, when its library limits sessions. */
export const HEARTBEAT_SECONDS = 30;

/** Without a report for this long, a player counts as closed. */
const SESSION_LEASE_SECONDS = 90;

/** Refuses when the viewer has as many other running sessions as the library allows. */
async function requireFreeSession(
  tx: QueryExecutor,
  params: { libraryId: string; viewerId: string; limit: number; sessionId?: string },
): Promise<void> {
  // Sessions of one viewer start one after the other, so two at once cannot both take the last place.
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `${params.libraryId}:${params.viewerId}`,
  ]);
  const res = await tx.query<{ active: number }>(
    `SELECT count(*)::int AS active FROM playback_sessions
     WHERE library_id = $1 AND viewer_id = $2 AND id IS DISTINCT FROM $3::uuid
       AND revoked_at IS NULL AND expires_at > now()
       AND (NOT heartbeat OR last_seen_at > now() - make_interval(secs => $4))`,
    [params.libraryId, params.viewerId, params.sessionId ?? null, SESSION_LEASE_SECONDS],
  );
  if (res.rows[0]!.active >= params.limit) {
    throw new ApiError(
      429,
      "too_many_sessions",
      `This viewer already watches in ${params.limit} other place(s), which is the limit`,
    );
  }
}

/**
 * Notes that a session is in use. One that was silent for a while lost its place, and only gets
 * it back while the library's limit allows another session.
 */
export async function touchPlaybackSession(
  pool: ApiServices["pool"],
  session: PlaybackSessionRow,
): Promise<void> {
  if (!session.heartbeat) return;
  const idleMs = Date.now() - session.last_seen_at.getTime();
  if (idleMs < (HEARTBEAT_SECONDS * 1000) / 2) return;
  await withTransaction(pool, async (tx) => {
    if (idleMs > SESSION_LEASE_SECONDS * 1000) {
      const res = await tx.query<Pick<LibraryRow, "max_concurrent_sessions">>(
        "SELECT max_concurrent_sessions FROM libraries WHERE id = $1",
        [session.library_id],
      );
      const limit = res.rows[0]?.max_concurrent_sessions;
      if (limit) {
        await requireFreeSession(tx, {
          libraryId: session.library_id,
          viewerId: session.viewer_id,
          sessionId: session.id,
          limit,
        });
      }
    }
    await tx.query("UPDATE playback_sessions SET last_seen_at = now() WHERE id = $1", [session.id]);
  });
}

/** Gives up the place of a player that was closed, so the viewer can go on elsewhere at once. */
export async function releasePlaybackSession(db: QueryExecutor, token: string): Promise<void> {
  await db.query(
    "UPDATE playback_sessions SET last_seen_at = 'epoch' WHERE token_hash = $1 AND heartbeat",
    [hashToken(token)],
  );
}

/** Starts a session that ties one viewer to one version of one video for a limited time. */
export async function createPlaybackSession(
  { pool, masterKey }: Pick<ApiServices, "pool" | "masterKey">,
  params: NewPlaybackSession,
): Promise<CreatedPlaybackSession> {
  const { video, version } = await requirePlayableVideo(pool, params.library.id, params.videoId);
  const captions = await listCaptions(pool, video.id);
  const { token, hash } = generateToken();
  const id = uuidv7();
  const sessionKey = params.library.strict_mode ? createSessionKey(id, masterKey) : null;
  const limit = params.library.max_concurrent_sessions;
  const row = await withTransaction(pool, async (tx) => {
    if (limit) {
      await requireFreeSession(tx, {
        libraryId: params.library.id,
        viewerId: params.viewerId,
        limit,
      });
    }
    const res = await tx.query<PlaybackSessionRow>(
      `INSERT INTO playback_sessions
         (id, library_id, video_id, video_version_id, viewer_id, token_hash, watermark_text, origin,
          ip_address, user_agent, expires_at, heartbeat, session_key_wrapped, is_preview)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        id,
        params.library.id,
        video.id,
        version.id,
        params.viewerId,
        hash,
        params.library.watermark_enabled ? params.watermark?.trim() || null : null,
        params.origin,
        params.ipAddress,
        params.userAgent?.slice(0, 500) ?? null,
        params.expiresAt,
        params.heartbeat,
        sessionKey?.wrapped ?? null,
        params.isPreview,
      ],
    );
    return res.rows[0]!;
  });
  return { row, token, keySecret: sessionKey?.secret ?? null, video, version, captions };
}

export function masterPlaylistUrl(env: AppEnv, videoId: string, token: string): string {
  return `${env.PUBLIC_API_URL}/play/${videoId}/master.m3u8?token=${encodeURIComponent(token)}`;
}

/** Where a session finds the captions of its video. */
export function captionUrls(
  env: AppEnv,
  { captions, video, token }: CreatedPlaybackSession,
): (CaptionTrack & { url: string })[] {
  return captions.map((track) => ({
    ...track,
    url: `${env.PUBLIC_API_URL}/play/${video.id}/captions/${track.language}.vtt?token=${encodeURIComponent(token)}`,
  }));
}

export function playbackSessionResource(
  session: CreatedPlaybackSession,
  env: AppEnv,
): PlaybackSession {
  return {
    id: session.row.id,
    videoId: session.video.id,
    version: session.version.version,
    viewerId: session.row.viewer_id,
    watermark: session.row.watermark_text,
    token: session.token,
    manifestUrl: masterPlaylistUrl(env, session.video.id, session.token),
    keySecret: session.keySecret,
    captions: captionUrls(env, session),
    expiresAt: session.row.expires_at.toISOString(),
  };
}

/**
 * Finds a session by its token, for one video, and refuses it when it may no longer be used.
 * Only a refresh may ask for expired sessions too: a fresh embed token brings them back.
 */
export async function requirePlaybackSession(
  db: QueryExecutor,
  token: string | undefined,
  videoId: string,
  options: { allowExpired?: boolean } = {},
): Promise<PlaybackSessionRow> {
  const res = token
    ? await db.query<PlaybackSessionRow>(
        "SELECT * FROM playback_sessions WHERE token_hash = $1",
        [hashToken(token)],
      )
    : undefined;
  const session = res?.rows[0];
  if (!session) {
    throw new ApiError(401, "invalid_session", "A valid playback session token is needed");
  }
  if (session.revoked_at) {
    throw new ApiError(403, "session_revoked", "This playback session was revoked");
  }
  if (!options.allowExpired && session.expires_at.getTime() <= Date.now()) {
    throw new ApiError(401, "session_expired", "This playback session has expired");
  }
  if (session.video_id !== videoId) {
    throw new ApiError(403, "video_mismatch", "This playback session is for another video");
  }
  return session;
}

/** Counts a key request and reports whether the session is still within its limit. */
export async function countKeyRequest(
  db: QueryExecutor,
  sessionId: string,
  maxPerMinute: number,
): Promise<boolean> {
  const res = await db.query<{ key_window_count: number }>(
    `UPDATE playback_sessions SET
       key_window_count = CASE
         WHEN key_window_started_at <= now() - interval '1 minute' THEN 1
         ELSE key_window_count + 1
       END,
       key_window_started_at = CASE
         WHEN key_window_started_at <= now() - interval '1 minute' THEN now()
         ELSE key_window_started_at
       END
     WHERE id = $1
     RETURNING key_window_count`,
    [sessionId],
  );
  return (res.rows[0]?.key_window_count ?? 0) <= maxPerMinute;
}
