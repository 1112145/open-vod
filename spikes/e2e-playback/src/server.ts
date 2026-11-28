import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { config } from "./config.js";
import { db, save, type Session, type Video } from "./db.js";
import { unwrapKey } from "./keys.js";
import { enqueue, segmentPrefix, templateKey } from "./pipeline.js";
import { M3U8, masterPlaylist, variantPlaylist } from "./playlists.js";
import { IMMUTABLE, completeUpload, getObject, readText, startUpload } from "./storage.js";
import { TokenError, signEmbedToken, verifyEmbedToken } from "./token.js";

const NO_STORE = { "cache-control": "no-store" };
const mediaBase = config.mediaBaseUrl || `${config.publicUrl}/media`;
const page = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
const templates = new Map<string, string>();

function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function publicVideo(video: Video) {
  const { upload: _upload, ...rest } = video;
  return rest;
}

function activeSession(sid: string | undefined): Session | undefined {
  const session = sid ? db.sessions[sid] : undefined;
  if (!session || session.revokedAt || Date.parse(session.expiresAt) <= Date.now()) return undefined;
  return session;
}

type SessionResult = { ok: true; session: Session } | { ok: false; error: string; status: 404 | 409 };

function createSession(videoId: string, viewer: string, ttlSeconds: number): SessionResult {
  const video = db.videos[videoId];
  if (!video) return { ok: false, error: "video_not_found", status: 404 };
  if (video.status !== "ready" || !video.keyId) return { ok: false, error: "video_not_ready", status: 409 };
  const ttl = Math.max(1, Math.min(ttlSeconds, config.sessionTtlSeconds));
  const session: Session = {
    id: randomUUID(),
    videoId,
    keyId: video.keyId,
    viewer,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
  };
  db.sessions[session.id] = session;
  save();
  return { ok: true, session };
}

const sessionBody = (s: Session) => ({
  sessionId: s.id,
  playlistUrl: `${config.publicUrl}/play/${s.id}/master.m3u8`,
  expiresAt: s.expiresAt,
});

/** Video routes, mounted under /v1 with the API key and, with DEV_TOOLS, under /dev/api without it. */
function videoRoutes(r: Hono): Hono {
  r.post("/videos", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const video: Video = {
      id: randomUUID(),
      title: String(body.title || "Untitled"),
      status: "created",
      createdAt: new Date().toISOString(),
    };
    db.videos[video.id] = video;
    save();
    return c.json(publicVideo(video), 201);
  });

  r.get("/videos", (c) =>
    c.json({
      videos: Object.values(db.videos)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(publicVideo),
    }),
  );

  r.get("/videos/:id", (c) => {
    const video = db.videos[c.req.param("id")];
    return video ? c.json(publicVideo(video)) : c.json({ error: "video_not_found" }, 404);
  });

  r.post("/videos/:id/uploads", async (c) => {
    const video = db.videos[c.req.param("id")];
    if (!video) return c.json({ error: "video_not_found" }, 404);
    if (video.status !== "created" && video.status !== "uploading") return c.json({ error: "upload_not_allowed" }, 409);
    const body = await c.req.json().catch(() => ({}));
    const size = Number(body.size);
    if (!Number.isSafeInteger(size) || size <= 0) return c.json({ error: "invalid_size" }, 400);
    const upload = await startUpload(video.id, size, String(body.contentType || "application/octet-stream"));
    Object.assign(video, {
      status: "uploading",
      size,
      upload: { uploadId: upload.uploadId, partSize: upload.partSize, partCount: upload.partCount },
    });
    save();
    return c.json(upload, 201);
  });

  r.post("/videos/:id/uploads/complete", async (c) => {
    const video = db.videos[c.req.param("id")];
    if (!video?.upload || video.status !== "uploading") return c.json({ error: "no_upload_in_progress" }, 409);
    const body = await c.req.json().catch(() => ({}));
    if (body.uploadId !== video.upload.uploadId) return c.json({ error: "unknown_upload" }, 400);
    const parts: { partNumber: number; etag: string }[] = Array.isArray(body.parts)
      ? body.parts.map((p: { partNumber?: unknown; etag?: unknown }) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) }))
      : [];
    if (parts.length !== video.upload.partCount) return c.json({ error: "missing_parts" }, 400);
    await completeUpload(video.id, video.upload.uploadId, parts);
    enqueue(video.id);
    return c.json(publicVideo(video), 202);
  });

  r.post("/videos/:id/playback-sessions", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const ttl = Number(body.ttlSeconds) || config.sessionTtlSeconds;
    const result = createSession(c.req.param("id"), String(body.viewer || "anonymous"), ttl);
    if (!result.ok) return c.json({ error: result.error }, result.status);
    return c.json(sessionBody(result.session), 201);
  });

  r.post("/playback-sessions/:sid/revoke", (c) => {
    const session = db.sessions[c.req.param("sid")];
    if (!session) return c.json({ error: "session_not_found" }, 404);
    session.revokedAt = new Date().toISOString();
    save();
    return c.json({ revoked: true });
  });

  return r;
}

const app = new Hono();

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal_error" }, 500);
});

app.get("/healthz", (c) => c.text("ok"));

// Server-to-server API: Authorization: Bearer <API_KEY>.
const api = new Hono();
api.use("*", async (c, next) => {
  const header = c.req.header("authorization") ?? "";
  if (!header.startsWith("Bearer ") || !sameSecret(header.slice(7), config.apiKey)) {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
});
app.route("/v1", videoRoutes(api));

// The embed page exchanges a signed embed token for a playback session.
app.post("/play/sessions", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  let claims;
  try {
    claims = verifyEmbedToken(String(body.token ?? ""), config.embedSecret);
  } catch (err) {
    return c.json({ error: err instanceof TokenError ? err.message : "invalid_token" }, 401);
  }
  const result = createSession(claims.vid, claims.sub ?? "anonymous", config.sessionTtlSeconds);
  if (!result.ok) return c.json({ error: result.error }, result.status);
  return c.json({ ...sessionBody(result.session), watermark: claims.wm ?? null }, 201);
});

// Per-session playlists, generated on every request and never cached.
app.get("/play/:sid/:file", async (c) => {
  const session = activeSession(c.req.param("sid"));
  if (!session) return c.text("forbidden", 403, NO_STORE);
  const video = db.videos[session.videoId];
  // The video was reprocessed since the session started: its key changed, so a new session is needed.
  if (!video?.renditions || !video.version || video.keyId !== session.keyId) return c.text("gone", 410, NO_STORE);
  const headers = { "content-type": M3U8, ...NO_STORE };
  const file = c.req.param("file");
  if (file === "master.m3u8") {
    const body = masterPlaylist(video.renditions, (name) => `${config.publicUrl}/play/${session.id}/${name}.m3u8`);
    return c.body(body, 200, headers);
  }
  const rendition = video.renditions.find((r) => `${r.name}.m3u8` === file);
  if (!rendition) return c.text("not found", 404, NO_STORE);
  const tKey = templateKey(video.id, video.version, rendition.name);
  let template = templates.get(tKey);
  if (!template) {
    template = await readText(config.s3.privateBucket, tKey);
    templates.set(tKey, template);
  }
  const keyUri = `${config.publicUrl}/keys/${session.keyId}?s=${session.id}`;
  const segmentBase = `${mediaBase}/${segmentPrefix(video.id, video.version, rendition.name)}`;
  return c.body(variantPlaylist(template, keyUri, segmentBase), 200, headers);
});

// Key server: the content key, only for a live session of the same video.
app.get("/keys/:keyId", (c) => {
  const sid = c.req.query("s");
  if (!sid) return c.text("unauthorized", 401, NO_STORE);
  const session = activeSession(sid);
  const record = db.keys[c.req.param("keyId")];
  if (!session || !record || session.keyId !== record.id) return c.text("forbidden", 403, NO_STORE);
  const key = new Uint8Array(unwrapKey(record.wrapped, record.id));
  return c.body(key, 200, { "content-type": "application/octet-stream", ...NO_STORE });
});

app.get("/embed/:videoId", (c) =>
  c.html(page("embed.html"), 200, {
    "content-security-policy": `frame-ancestors ${config.frameAncestors}`,
    "referrer-policy": "strict-origin-when-cross-origin",
  }),
);

// Without MEDIA_BASE_URL this server stands in for the CDN in front of the media bucket.
if (!config.mediaBaseUrl) {
  app.get("/media/*", async (c) => {
    const key = c.req.path.slice("/media/".length);
    if (!key.startsWith("videos/") || key.includes("..")) return c.notFound();
    try {
      const obj = await getObject(config.s3.mediaBucket, key, c.req.header("range"));
      const headers: Record<string, string> = {
        "content-type": obj.ContentType ?? "video/mp2t",
        "cache-control": IMMUTABLE,
        "accept-ranges": "bytes",
      };
      if (obj.ContentLength !== undefined) headers["content-length"] = String(obj.ContentLength);
      if (obj.ContentRange) headers["content-range"] = obj.ContentRange;
      if (!obj.Body) return c.notFound();
      return new Response(obj.Body.transformToWebStream(), { status: obj.ContentRange ? 206 : 200, headers });
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return c.notFound();
      throw err;
    }
  });
}

// Local testing only: upload page, API without a key, token minting.
if (config.devTools) {
  app.route("/dev/api", videoRoutes(new Hono()));
  app.get("/", (c) => c.html(page("index.html")));
  app.get("/dev/iframe", (c) => c.html(page("iframe.html")));
  const devToken = (vid: string) =>
    signEmbedToken({ vid, sub: "dev", wm: "dev@open-vod", exp: Math.floor(Date.now() / 1000) + 3600 }, config.embedSecret);
  app.get("/dev/play/:id", (c) => {
    const engine = c.req.query("engine");
    const query = new URLSearchParams({ token: devToken(c.req.param("id")), ...(engine ? { engine } : {}) });
    return c.redirect(`/embed/${c.req.param("id")}?${query}`);
  });
  app.get("/dev/embed-url/:id", (c) => c.json({ url: `/embed/${c.req.param("id")}?token=${devToken(c.req.param("id"))}` }));
}

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`spike listening on port ${info.port}, public URL ${config.publicUrl}${config.devTools ? " (test page at /)" : ""}`);
});
