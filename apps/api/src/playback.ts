import {
  type AppEnv,
  generateToken,
  hashToken,
  type LibraryRow,
  type PlaybackSessionRow,
  type QueryExecutor,
  uuidv7,
  type VideoRow,
  type VideoVersionRow,
} from "@open-vod/core";
import type { PlaybackSession } from "@open-vod/sdk";
import { ApiError } from "./http.js";
import type { ApiServices } from "./services.js";

export interface NewPlaybackSession {
  library: LibraryRow;
  videoId: string;
  viewerId: string;
  watermark: string | null;
  expiresAt: Date;
  origin: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface CreatedPlaybackSession {
  row: PlaybackSessionRow;
  token: string;
  video: VideoRow;
  version: VideoVersionRow;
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

/** Starts a session that ties one viewer to one version of one video for a limited time. */
export async function createPlaybackSession(
  { pool }: Pick<ApiServices, "pool">,
  params: NewPlaybackSession,
): Promise<CreatedPlaybackSession> {
  const { video, version } = await requirePlayableVideo(pool, params.library.id, params.videoId);
  const { token, hash } = generateToken();
  const res = await pool.query<PlaybackSessionRow>(
    `INSERT INTO playback_sessions
       (id, library_id, video_id, video_version_id, viewer_id, token_hash, watermark_text, origin,
        ip_address, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      uuidv7(),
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
    ],
  );
  return { row: res.rows[0]!, token, video, version };
}

export function masterPlaylistUrl(env: AppEnv, videoId: string, token: string): string {
  return `${env.PUBLIC_API_URL}/play/${videoId}/master.m3u8?token=${encodeURIComponent(token)}`;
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
