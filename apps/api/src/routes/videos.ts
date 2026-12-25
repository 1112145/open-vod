import {
  announceVideoEvent,
  assertVideoIdle,
  findCaptions,
  isUniqueViolation,
  JOB_PRIORITIES,
  languageName,
  lockVideo,
  normalizeLanguage,
  OutboundError,
  parseOutboundUrl,
  planParts,
  repackageVideo,
  retryProcessing,
  signEmbedToken,
  startVersionFromUrl,
  toWebVtt,
  unwrapEmbedSecrets,
  type UploadRow,
  uuidv7,
  VideoStatusSchema,
  withTransaction,
} from "@open-vod/core";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { auditRequest } from "../audit.js";
import { ApiError, notFound, readBody, readIdParam, readQuery } from "../http.js";
import { createPlaybackSession, playbackSessionResource } from "../playback.js";
import { requireLibrary, requirePrincipal, requireUser } from "../principal.js";
import { embedUrl, uploadResource, videoResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";
import { findVideo, findVideos } from "../videos.js";

const PREVIEW_TTL_SECONDS = 3600;

const TitleSchema = z.string().trim().min(1).max(500);
const ExternalIdSchema = z.string().trim().min(1).max(255);
const MetadataSchema = z.record(z.string().max(100), z.unknown()).refine(
  (value) => JSON.stringify(value).length <= 16_384,
  "must be at most 16 KiB of JSON",
);
const ChaptersSchema = z
  .array(
    z.object({ start: z.number().min(0).max(1_000_000), title: z.string().trim().min(1).max(200) }),
  )
  .max(500)
  .transform((chapters) => chapters.sort((a, b) => a.start - b.start))
  .refine(
    (chapters) => chapters.every(({ start }, index) => start !== chapters[index - 1]?.start),
    "must not begin at the same time",
  );

function readLanguageParam(c: Context<ApiHonoEnv>): string {
  const language = normalizeLanguage(c.req.param("language") ?? "");
  if (!language) {
    throw new ApiError(400, "invalid_request", 'language: must be a tag such as "en" or "pt-BR"');
  }
  return language;
}

const captionsNotFound = (): ApiError =>
  new ApiError(404, "captions_not_found", "This video has no captions in this language");

/** Explains constraint failures of the videos table in terms of the request. */
function explainVideoError(error: unknown): never {
  if (isUniqueViolation(error, "videos_library_external_id_uidx")) {
    throw new ApiError(
      409,
      "external_id_taken",
      "Another video of this library already has this external ID",
    );
  }
  if ((error as { code?: unknown } | null)?.code === "23503") {
    throw notFound("collection");
  }
  throw error;
}

export function createVideoRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { env, pool, boss, storage, cdn, masterKey } = services;
  const routes = new Hono<ApiHonoEnv>();

  const readVideo = async (libraryId: string, id: string) => {
    const video = await findVideo(pool, libraryId, id);
    if (!video) throw notFound("video");
    return videoResource(video, env, cdn);
  };

  routes.get("/", async (c) => {
    const library = await requireLibrary(c, pool, "read", "video");
    const query = readQuery(
      c,
      z.object({
        status: VideoStatusSchema.exclude(["deleted"]).optional(),
        q: z.string().max(200).optional(),
        collectionId: z.union([z.uuid(), z.literal("none")]).optional(),
        externalId: ExternalIdSchema.optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        cursor: z.uuid().optional(),
      }),
    );
    const videos = await findVideos(pool, {
      libraryId: library.id,
      status: query.status,
      collectionId: query.collectionId === "none" ? null : query.collectionId,
      externalId: query.externalId,
      search: query.q?.trim() || undefined,
      after: query.cursor,
      limit: query.limit + 1,
    });
    const page = videos.slice(0, query.limit);
    return c.json({
      videos: page.map((video) => videoResource(video, env, cdn)),
      nextCursor: videos.length > query.limit ? page.at(-1)!.id : null,
    });
  });

  routes.post("/", async (c) => {
    const library = await requireLibrary(c, pool, "create", "video");
    const body = await readBody(
      c,
      z.object({
        title: TitleSchema,
        collectionId: z.uuid().nullish(),
        externalId: ExternalIdSchema.nullish(),
        metadata: MetadataSchema.optional(),
        chapters: ChaptersSchema.optional(),
      }),
    );
    const id = uuidv7();
    await withTransaction(pool, async (tx) => {
      await tx.query(
        `INSERT INTO videos (id, library_id, title, collection_id, external_id, metadata, chapters)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
        [
          id,
          library.id,
          body.title,
          body.collectionId ?? null,
          body.externalId ?? null,
          JSON.stringify(body.metadata ?? {}),
          JSON.stringify(body.chapters ?? []),
        ],
      );
      await announceVideoEvent(tx, boss, "video.created", { videoId: id });
    }).catch(explainVideoError);
    return c.json({ video: await readVideo(library.id, id) }, 201);
  });

  routes.get("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "read", "video");
    return c.json({ video: await readVideo(library.id, readIdParam(c, "video")) });
  });

  routes.patch("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "update", "video");
    const id = readIdParam(c, "video");
    const body = await readBody(
      c,
      z.object({
        title: TitleSchema.optional(),
        collectionId: z.uuid().nullable().optional(),
        externalId: ExternalIdSchema.nullable().optional(),
        metadata: MetadataSchema.optional(),
        chapters: ChaptersSchema.optional(),
      }),
    );
    const res = await pool
      .query(
        `UPDATE videos SET
           title = COALESCE($3, title),
           collection_id = CASE WHEN $4 THEN $5::uuid ELSE collection_id END,
           external_id = CASE WHEN $6 THEN $7::text ELSE external_id END,
           metadata = COALESCE($8::jsonb, metadata),
           chapters = COALESCE($9::jsonb, chapters)
         WHERE id = $1 AND library_id = $2 AND deleted_at IS NULL`,
        [
          id,
          library.id,
          body.title ?? null,
          body.collectionId !== undefined,
          body.collectionId ?? null,
          body.externalId !== undefined,
          body.externalId ?? null,
          body.metadata ? JSON.stringify(body.metadata) : null,
          body.chapters ? JSON.stringify(body.chapters) : null,
        ],
      )
      .catch(explainVideoError);
    if (res.rowCount === 0) throw notFound("video");
    return c.json({ video: await readVideo(library.id, id) });
  });

  // Hides the video at once. Its files stay for a while, so a mistake can be undone by an
  // operator; the maintenance job removes them after DELETED_VIDEO_RETENTION.
  routes.delete("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "delete", "video");
    const id = readIdParam(c, "video");
    const openUpload = await withTransaction(pool, async (tx) => {
      const video = await lockVideo(tx, id, library.id);
      if (!video) throw notFound("video");
      await tx.query("UPDATE videos SET status = 'deleted', deleted_at = now() WHERE id = $1", [
        id,
      ]);
      await tx.query(
        `UPDATE playback_sessions SET revoked_at = now()
         WHERE video_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
        [id],
      );
      const upload = await tx.query<UploadRow>(
        `UPDATE uploads SET status = 'aborted', aborted_at = now()
         WHERE video_id = $1 AND status = 'open'
         RETURNING *`,
        [id],
      );
      await announceVideoEvent(tx, boss, "video.deleted", { videoId: id });
      await auditRequest(services, c, tx, {
        action: "video_deleted",
        library,
        target: { id, name: video.title },
      });
      return upload.rows[0];
    });
    if (openUpload) {
      await storage
        .abortMultipartUpload("private", openUpload.object_key, openUpload.s3_upload_id)
        .catch((error: unknown) => {
          // The bucket's lifecycle rule or the purge job removes what is left.
          console.warn("Could not abort the upload of a deleted video:", error);
        });
    }
    return c.json({ id, status: "deleted" });
  });

  routes.get("/:id/captions/:language", async (c) => {
    const library = await requireLibrary(c, pool, "read", "video");
    const video = await findVideo(pool, library.id, readIdParam(c, "video"));
    if (!video) throw notFound("video");
    const captions = await findCaptions(pool, video.id, readLanguageParam(c));
    if (!captions) throw captionsNotFound();
    return c.json({ captions });
  });

  routes.put("/:id/captions/:language", async (c) => {
    const library = await requireLibrary(c, pool, "update", "video");
    const id = readIdParam(c, "video");
    const language = readLanguageParam(c);
    const body = await readBody(
      c,
      z.object({ content: z.string(), label: z.string().trim().min(1).max(100).optional() }),
    );
    const content = toWebVtt(body.content);
    if (!content) {
      throw new ApiError(
        400,
        "invalid_captions",
        "This is not a WebVTT or SubRip file, or it has no captions in it",
      );
    }
    const label = body.label ?? languageName(language);
    const res = await pool.query(
      `INSERT INTO video_captions (video_id, language, label, content)
       SELECT id, $3, $4, $5 FROM videos
       WHERE id = $1 AND library_id = $2 AND deleted_at IS NULL
       ON CONFLICT (video_id, language) DO UPDATE
         SET label = EXCLUDED.label, content = EXCLUDED.content, updated_at = now()`,
      [id, library.id, language, label, content],
    );
    if (res.rowCount === 0) throw notFound("video");
    return c.json({ captions: { language, label } });
  });

  routes.delete("/:id/captions/:language", async (c) => {
    const library = await requireLibrary(c, pool, "update", "video");
    const video = await findVideo(pool, library.id, readIdParam(c, "video"));
    if (!video) throw notFound("video");
    const res = await pool.query(
      "DELETE FROM video_captions WHERE video_id = $1 AND language = $2",
      [video.id, readLanguageParam(c)],
    );
    if (res.rowCount === 0) throw captionsNotFound();
    return c.body(null, 204);
  });

  routes.post("/:id/uploads", async (c) => {
    const library = await requireLibrary(c, pool, "create", "upload");
    const videoId = readIdParam(c, "video");
    const body = await readBody(
      c,
      z.object({
        filename: z.string().trim().min(1).max(500),
        fileSize: z.number().int().positive(),
        contentType: z.string().trim().max(200).optional(),
      }),
    );
    if (body.fileSize > env.MAX_UPLOAD_SIZE) {
      throw new ApiError(
        413,
        "file_too_large",
        `The file is larger than the limit of ${env.MAX_UPLOAD_SIZE} bytes`,
      );
    }

    const upload = await withTransaction(pool, async (tx) => {
      const video = await lockVideo(tx, videoId, library.id);
      if (!video) throw notFound("video");
      await assertVideoIdle(tx, video);

      const uploadId = uuidv7();
      const objectKey = `sources/${videoId}/${uploadId}`;
      const contentType = body.contentType || "application/octet-stream";
      const { partSizeBytes, partCount } = planParts(body.fileSize);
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
          body.filename,
          contentType,
          body.fileSize,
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
    return c.json({ upload: uploadResource(upload, []) }, 201);
  });

  routes.post("/:id/import", async (c) => {
    const library = await requireLibrary(c, pool, "create", "upload");
    const id = readIdParam(c, "video");
    const body = await readBody(
      c,
      z.object({
        url: z.string().trim().max(8000),
        priority: z.enum(["interactive", "normal", "bulk"]).optional(),
      }),
    );
    let url: string;
    try {
      url = parseOutboundUrl(body.url).href;
    } catch (error) {
      if (error instanceof OutboundError) throw new ApiError(400, error.code, error.message);
      throw error;
    }
    const isPerson = requirePrincipal(c).type === "user";
    const priority = JOB_PRIORITIES[body.priority ?? (isPerson ? "interactive" : "normal")];
    await withTransaction(pool, async (tx) => {
      const video = await lockVideo(tx, id, library.id);
      if (!video) throw notFound("video");
      await startVersionFromUrl(tx, boss, { video, url, priority });
    });
    return c.json({ video: await readVideo(library.id, id) }, 202);
  });

  routes.post("/:id/retry", async (c) => {
    const library = await requireLibrary(c, pool, "update", "video");
    const id = readIdParam(c, "video");
    await withTransaction(pool, async (tx) => {
      const video = await lockVideo(tx, id, library.id);
      if (!video) throw notFound("video");
      await retryProcessing(tx, boss, video, JOB_PRIORITIES.interactive);
    });
    return c.json({ video: await readVideo(library.id, id) });
  });

  routes.post("/:id/repackage", async (c) => {
    const library = await requireLibrary(c, pool, "update", "video");
    const id = readIdParam(c, "video");
    await withTransaction(pool, async (tx) => {
      const video = await lockVideo(tx, id, library.id);
      if (!video) throw notFound("video");
      await repackageVideo(tx, boss, video);
    });
    return c.json({ video: await readVideo(library.id, id) }, 202);
  });

  // For native apps: their own server creates the session and hands the manifest URL to the app.
  routes.post("/:id/playback-sessions", async (c) => {
    const library = await requireLibrary(c, pool, "create", "playback_session");
    const id = readIdParam(c, "video");
    const body = await readBody(
      c,
      z.object({
        viewerId: z.string().trim().min(1).max(255),
        watermark: z.string().max(200).optional(),
        expiresIn: z.number().int().positive().optional(),
      }),
    );
    const ttlSeconds = Math.min(body.expiresIn ?? 3600, env.PLAYBACK_SESSION_MAX_TTL);
    const session = await createPlaybackSession(services, {
      library,
      videoId: id,
      viewerId: body.viewerId,
      watermark: body.watermark ?? null,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      origin: null,
      heartbeat: false,
      ipAddress: null,
      userAgent: null,
    });
    return c.json({ session: playbackSessionResource(session, env) }, 201);
  });

  // A short-lived embed URL for the dashboard's own preview, watermarked with who is looking.
  routes.post("/:id/preview", async (c) => {
    const principal = requireUser(c);
    const library = await requireLibrary(c, pool, "read", "video");
    const video = await findVideo(pool, library.id, readIdParam(c, "video"));
    if (!video) throw notFound("video");
    const secret = unwrapEmbedSecrets(library, masterKey).at(-1);
    if (!secret) {
      throw new ApiError(409, "embed_secret_not_found", "This library has no embed secret");
    }
    const exp = Math.floor(Date.now() / 1000) + PREVIEW_TTL_SECONDS;
    const token = signEmbedToken({
      claims: {
        vid: video.id,
        sub: `dashboard:${principal.userId}`,
        wm: principal.email.slice(0, 200),
        exp,
        preview: true,
      },
      kid: secret.kid,
      secret: secret.secret,
    });
    return c.json({
      url: `${embedUrl(env, library.slug, video.id)}?token=${encodeURIComponent(token)}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    });
  });

  return routes;
}
