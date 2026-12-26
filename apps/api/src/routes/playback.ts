import {
  type ContentKeyRow,
  contentKeyAad,
  EmbedTokenError,
  type EmbedTokenClaims,
  findCaptions,
  findLibrary,
  findLibraryBySlug,
  hashToken,
  type LibraryRow,
  normalizeOrigin,
  type QueryExecutor,
  recordProgress,
  recordView,
  renderMasterPlaylist,
  renderMediaPlaylist,
  renderPreviewsVtt,
  streamToString,
  unwrapEmbedSecrets,
  unwrapKey,
  verifyEmbedToken,
  type VideoVersionRow,
  withTransaction,
  wrapForSession,
} from "@open-vod/core";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { clientIp } from "../client-ip.js";
import * as contract from "../contract/schemas.js";
import { ApiError, notFound, readBody, readIdParam } from "../http.js";
import {
  captionUrls,
  countKeyRequest,
  createPlaybackSession,
  HEARTBEAT_SECONDS,
  masterPlaylistUrl,
  releasePlaybackSession,
  requirePlaybackSession,
  touchPlaybackSession,
} from "../playback.js";
import { requireLibrary } from "../principal.js";
import { logoUrl, posterUrls } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

const PLAYLIST_CONTENT_TYPE = "application/vnd.apple.mpegurl";
const TEMPLATE_CACHE_ENTRIES = 500;

/** Finds a library by the short name or ID in an embed URL. */
function findEmbedLibrary(db: QueryExecutor, reference: string): Promise<LibraryRow | null> {
  const isId = z.uuid().safeParse(reference).success;
  return isId ? findLibrary(db, reference) : findLibraryBySlug(db, reference);
}

/** Lets the player's origin, and no other, read responses in a browser. */
function allowPlayerOrigin(playerOrigin: string): MiddlewareHandler<ApiHonoEnv> {
  return async (c, next) => {
    c.header("Access-Control-Allow-Origin", playerOrigin);
    c.header("Vary", "Origin");
    if (c.req.method === "OPTIONS") {
      c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      c.header("Access-Control-Allow-Headers", "Content-Type");
      c.header("Access-Control-Max-Age", "600");
      return c.body(null, 204);
    }
    await next();
    return undefined;
  };
}

/** Revoking sessions: part of the admin API, for owners, editors and full API keys. */
export function createPlaybackSessionRoutes({ pool }: ApiServices): Hono<ApiHonoEnv> {
  const routes = new Hono<ApiHonoEnv>();
  routes.delete("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "delete", "playback_session");
    const res = await pool.query(
      `UPDATE playback_sessions SET revoked_at = COALESCE(revoked_at, now())
       WHERE id = $1 AND library_id = $2`,
      [readIdParam(c, "playback session"), library.id],
    );
    if (res.rowCount === 0) throw notFound("playback session");
    return c.body(null, 204);
  });
  return routes;
}

/** Token exchange, playlists and keys: everything the player itself talks to. */
export function createPlayRoutes(services: ApiServices): {
  play: Hono<ApiHonoEnv>;
  keys: Hono<ApiHonoEnv>;
} {
  const { env, pool, storage, cdn, masterKey, trustedProxies, counters } = services;
  const playerOrigin = new URL(env.PUBLIC_PLAYER_URL).origin;
  const dashboardOrigin = new URL(env.PUBLIC_DASHBOARD_URL).origin;

  const verifyToken = (library: LibraryRow, token: string): EmbedTokenClaims => {
    const secrets = new Map(
      unwrapEmbedSecrets(library, masterKey).map(({ kid, secret }) => [kid, secret]),
    );
    try {
      return verifyEmbedToken(token, (kid) => secrets.get(kid));
    } catch (error) {
      if (!(error instanceof EmbedTokenError)) throw error;
      counters.rejectedTokens += 1;
      throw new ApiError(401, error.code, error.message);
    }
  };

  const verifyTokenForVideo = (
    library: LibraryRow,
    token: string,
    videoId: string,
  ): EmbedTokenClaims => {
    const claims = verifyToken(library, token);
    if (claims.vid !== videoId) {
      counters.rejectedTokens += 1;
      throw new ApiError(403, "video_mismatch", "This embed token was issued for another video");
    }
    return claims;
  };

  const sessionExpiry = (claims: EmbedTokenClaims): Date =>
    new Date(Math.min(claims.exp * 1000, Date.now() + env.PLAYBACK_SESSION_MAX_TTL * 1000));

  const segmentQuery = (version: VideoVersionRow, expiresAt: Date): string | null =>
    cdn.signPrefix(version.media_prefix!, expiresAt);
  const findVersion = async (id: string): Promise<VideoVersionRow> => {
    const res = await pool.query<VideoVersionRow>("SELECT * FROM video_versions WHERE id = $1", [id]);
    return res.rows[0]!;
  };

  const play = new Hono<ApiHonoEnv>();
  play.use(allowPlayerOrigin(playerOrigin));
  play.use(async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  play.post("/sessions", async (c) => {
    const body = await readBody(c, contract.PlayerSessionRequest);
    const library = await findEmbedLibrary(pool, body.library);
    if (!library) throw notFound("video");
    const claims = verifyTokenForVideo(library, body.token, body.video);
    const session = await createPlaybackSession(services, {
      library,
      videoId: claims.vid,
      viewerId: claims.sub,
      watermark: claims.wm ?? null,
      expiresAt: sessionExpiry(claims),
      origin: body.embedOrigin ? normalizeOrigin(body.embedOrigin) : null,
      heartbeat: true,
      isPreview: claims.preview === true,
      ipAddress: clientIp(c, trustedProxies),
      userAgent: c.req.header("user-agent") ?? null,
    });
    return c.json(
      {
        sessionId: session.row.id,
        sessionToken: session.token,
        keySecret: session.keySecret,
        manifestUrl: masterPlaylistUrl(env, session.video.id, session.token),
        /** The signature in the query of every segment, or null when the CDN asks for none. */
        segmentQuery: segmentQuery(session.version, session.row.expires_at),
        /** WebVTT that maps times to small pictures, or null while there are none. */
        previewsUrl: session.version.previews_key
          ? `${env.PUBLIC_API_URL}/play/${session.video.id}/previews.vtt?token=${encodeURIComponent(session.token)}`
          : null,
        captions: captionUrls(env, session),
        expiresAt: session.row.expires_at.toISOString(),
        viewerId: session.row.viewer_id,
        watermark: session.row.watermark_text,
        /** How often to report that the player is still open, or null when nobody counts. */
        heartbeatSeconds: library.max_concurrent_sessions ? HEARTBEAT_SECONDS : null,
        theme: {
          accentColor: library.player_theme.accentColor ?? null,
          logoUrl: logoUrl(env, library),
        },
        video: {
          id: session.video.id,
          title: session.video.title,
          titles: session.video.titles,
          chapters: session.video.chapters,
          durationSeconds: session.version.duration_seconds,
          width: session.version.width,
          height: session.version.height,
          posterUrl: posterUrls(cdn, session.version),
        },
      },
      201,
    );
  });

  // Extends a running session, so its URLs keep working and playback does not restart.
  play.post("/sessions/refresh", async (c) => {
    const body = await readBody(c, contract.PlayerSessionRenewal);
    const session = await requirePlaybackSession(pool, body.sessionToken, body.video, {
      allowExpired: true,
    });
    const library = await findLibrary(pool, session.library_id);
    if (!library) throw notFound("video");
    const claims = verifyTokenForVideo(library, body.token, body.video);
    if (claims.sub !== session.viewer_id) {
      throw new ApiError(403, "viewer_mismatch", "This embed token was issued for another viewer");
    }
    const expiresAt = sessionExpiry(claims);
    await pool.query("UPDATE playback_sessions SET expires_at = $2 WHERE id = $1", [
      session.id,
      expiresAt,
    ]);
    const version = await findVersion(session.video_version_id);
    return c.json({
      expiresAt: expiresAt.toISOString(),
      segmentQuery: segmentQuery(version, expiresAt),
    });
  });

  play.post("/sessions/heartbeat", async (c) => {
    const body = await readBody(c, contract.PlayerHeartbeat);
    // A new embed token may still extend an expired session, which must not lose its place.
    const session = await requirePlaybackSession(pool, body.sessionToken, body.video, {
      allowExpired: true,
    });
    await touchPlaybackSession(pool, session);
    return c.json({ status: "ok" });
  });

  // Sent as text, because browsers send no preflight request while a page closes.
  play.post("/sessions/progress", async (c) => {
    const { sessionToken, video, ...report } = await readBody(c, contract.PlayerProgress);
    const session = { tokenHash: hashToken(sessionToken), videoId: video };
    if (!(await withTransaction(pool, (tx) => recordProgress(tx, session, report)))) {
      throw new ApiError(401, "invalid_session", "A valid playback session token is needed");
    }
    return c.body(null, 204);
  });

  // Sent while the page closes, as text, because browsers send no preflight request by then.
  play.post("/sessions/end", async (c) => {
    const { sessionToken } = await readBody(c, contract.PlayerGoodbye);
    await releasePlaybackSession(pool, sessionToken);
    return c.body(null, 204);
  });

  // Asked by the web server in front of the player before it serves an embed page. The answer
  // becomes the page's frame-ancestors policy, which browsers enforce.
  play.get("/embed-policy", async (c) => {
    const library = await findEmbedLibrary(pool, c.req.query("library") ?? "");
    const ancestors = [...(library?.allowed_origins ?? [])];
    const token = c.req.query("token");
    if (library && token) {
      try {
        if (verifyToken(library, token).preview) ancestors.push(dashboardOrigin);
      } catch {
        // The player explains bad tokens itself; they only miss the dashboard exception here.
      }
    }
    c.header("X-Frame-Ancestors", ancestors.length > 0 ? ancestors.join(" ") : "'none'");
    return c.body(null, 204);
  });

  const findSessionVersion = async (
    c: Context<ApiHonoEnv>,
  ): Promise<{ version: VideoVersionRow; token: string; expiresAt: Date }> => {
    const token = c.req.query("token") ?? "";
    let session;
    try {
      session = await requirePlaybackSession(pool, token, readIdParam(c, "video", "videoId"));
      await touchPlaybackSession(pool, session);
    } catch (error) {
      counters.rejectedTokens += 1;
      throw error;
    }
    const version = await findVersion(session.video_version_id);
    return { version, token, expiresAt: session.expires_at };
  };

  play.get("/:videoId/master.m3u8", async (c) => {
    const { version, token } = await findSessionVersion(c);
    const query = `token=${encodeURIComponent(token)}`;
    const playlist = renderMasterPlaylist(
      version.renditions,
      ({ name }) =>
        `${env.PUBLIC_API_URL}/play/${version.video_id}/${encodeURIComponent(name)}/index.m3u8?${query}`,
      version.audio_tracks,
    );
    return c.body(playlist, 200, { "Content-Type": PLAYLIST_CONTENT_TYPE });
  });

  // Templates never change: their key contains the version. Oldest entries leave first.
  const templates = new Map<string, string>();
  const loadTemplate = async (key: string): Promise<string> => {
    const cached = templates.get(key);
    if (cached !== undefined) return cached;
    const object = await storage.getObject("media", key);
    const template = await streamToString(object.body);
    templates.set(key, template);
    if (templates.size > TEMPLATE_CACHE_ENTRIES) {
      templates.delete(templates.keys().next().value!);
    }
    return template;
  };

  play.get("/:videoId/previews.vtt", async (c) => {
    const { version, expiresAt } = await findSessionVersion(c);
    const key = version.previews_key;
    if (!key) throw notFound("previews");
    const folder = key.slice(0, key.lastIndexOf("/") + 1);
    const query = cdn.signPrefix(folder, expiresAt);
    const vtt = renderPreviewsVtt(await loadTemplate(key), (name) => {
      const url = cdn.resolveUrl(`${folder}${name}`);
      return query ? `${url}?${query}` : url;
    });
    return c.body(vtt, 200, { "Content-Type": "text/vtt; charset=utf-8" });
  });

  play.get("/:videoId/captions/:file{.+\\.vtt}", async (c) => {
    const { version } = await findSessionVersion(c);
    const language = c.req.param("file").slice(0, -".vtt".length);
    const captions = await findCaptions(pool, version.video_id, language);
    if (!captions) throw notFound("file");
    return c.body(captions.content, 200, { "Content-Type": "text/vtt; charset=utf-8" });
  });

  play.get("/:videoId/:rendition/index.m3u8", async (c) => {
    const { version, token, expiresAt } = await findSessionVersion(c);
    // A sound track of its own is packaged and protected like a rendition.
    const media = [...version.renditions, ...version.audio_tracks.filter((track) => !track.isInVideo)];
    const found = media.find(({ name }) => name === c.req.param("rendition"));
    if (!found) throw notFound("rendition");
    const mediaPrefix = `${version.media_prefix}${found.name}`;
    const playlist = renderMediaPlaylist({
      template: await loadTemplate(`${mediaPrefix}/index.m3u8`),
      mediaPrefix,
      cdn,
      segmentQuery: segmentQuery(version, expiresAt),
      resolveKeyUri: (index) =>
        `${env.PUBLIC_API_URL}/keys/${version.video_id}/${index}?token=${encodeURIComponent(token)}`,
    });
    return c.body(playlist, 200, { "Content-Type": PLAYLIST_CONTENT_TYPE });
  });

  const keys = new Hono<ApiHonoEnv>();
  keys.use(allowPlayerOrigin(playerOrigin));
  keys.use(async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  keys.get("/:videoId/:index", async (c) => {
    counters.keyRequests += 1;
    const videoId = readIdParam(c, "video", "videoId");
    let sessionId: string | null = null;
    let status = 200;
    try {
      const session = await requirePlaybackSession(pool, c.req.query("token"), videoId);
      sessionId = session.id;
      await touchPlaybackSession(pool, session);
      if (!(await countKeyRequest(pool, session.id, env.KEY_REQUESTS_PER_MINUTE))) {
        c.header("Retry-After", "60");
        throw new ApiError(429, "too_many_key_requests", "Too many key requests in one minute");
      }
      const index = Number(c.req.param("index"));
      const res = Number.isSafeInteger(index)
        ? await pool.query<ContentKeyRow>(
            "SELECT * FROM content_keys WHERE video_version_id = $1 AND key_index = $2",
            [session.video_version_id, index],
          )
        : undefined;
      const row = res?.rows[0];
      if (!row) throw notFound("key");
      if (!session.viewed_at) await withTransaction(pool, (tx) => recordView(tx, session));
      let key = unwrapKey(row.wrapped_key, contentKeyAad(row.id), masterKey);
      if (session.session_key_wrapped) {
        key = wrapForSession(key, {
          sessionId: session.id,
          sessionKeyWrapped: session.session_key_wrapped,
          masterKey,
        });
      }
      return c.body(new Uint8Array(key), 200, { "Content-Type": "application/octet-stream" });
    } catch (error) {
      status = error instanceof ApiError ? error.status : 500;
      if (status === 401 || status === 403) counters.rejectedTokens += 1;
      throw error;
    } finally {
      // One line per request, so odd patterns such as one session on many addresses stand out.
      console.log(
        JSON.stringify({
          level: "info",
          event: "key_request",
          status,
          sessionId,
          videoId,
          keyIndex: c.req.param("index"),
          ip: clientIp(c, trustedProxies),
          userAgent: c.req.header("user-agent") ?? null,
        }),
      );
    }
  });

  return { play, keys };
}
