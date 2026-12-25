import { PART_URL_TTL_SECONDS, type UploadedPart, type UploadRow } from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { ApiError, notFound, readBody, readIdParam } from "../http.js";
import { requireLibrary, requirePrincipal } from "../principal.js";
import { uploadResource, videoResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";
import { assertOpen, cancelUpload, findUpload, finishUpload } from "../uploads.js";
import { findVideo } from "../videos.js";

const MAX_PART_URLS_PER_REQUEST = 100;

export function createUploadRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { env, pool, storage, publicStorage, cdn } = services;
  const routes = new Hono<ApiHonoEnv>();

  const touch = async (upload: UploadRow): Promise<void> => {
    await pool.query("UPDATE uploads SET last_activity_at = now() WHERE id = $1", [upload.id]);
  };

  /** What storage holds is the truth about an upload; the API keeps no record of single parts. */
  const listStoredParts = (upload: UploadRow): Promise<UploadedPart[]> =>
    storage.listParts("private", upload.object_key, upload.s3_upload_id);

  routes.get("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "read", "upload");
    const upload = await findUpload(pool, library, readIdParam(c, "upload"));
    if (upload.status !== "open") {
      return c.json({ upload: uploadResource(upload) });
    }
    await touch(upload);
    return c.json({ upload: uploadResource(upload, await listStoredParts(upload)) });
  });

  routes.post("/:id/parts", async (c) => {
    const library = await requireLibrary(c, pool, "update", "upload");
    const body = await readBody(
      c,
      z.object({
        partNumbers: z.array(z.number().int().positive()).min(1).max(MAX_PART_URLS_PER_REQUEST),
        /** "internal" signs for the address storage has inside the server's own network. */
        network: z.enum(["public", "internal"]).default("public"),
      }),
    );
    const upload = await findUpload(pool, library, readIdParam(c, "upload"));
    assertOpen(upload);
    const tooHigh = body.partNumbers.find((partNumber) => partNumber > upload.part_count);
    if (tooHigh !== undefined) {
      throw new ApiError(
        400,
        "invalid_request",
        `partNumbers: this upload has ${upload.part_count} parts, there is no part ${tooHigh}`,
      );
    }
    await touch(upload);

    const signer = body.network === "internal" ? storage : publicStorage;
    const expiresAt = new Date(Date.now() + PART_URL_TTL_SECONDS * 1000).toISOString();
    const parts = await Promise.all(
      [...new Set(body.partNumbers)].map(async (partNumber) => ({
        partNumber,
        url: await signer.presignPartUpload(
          "private",
          upload.object_key,
          upload.s3_upload_id,
          partNumber,
          { expiresInSeconds: PART_URL_TTL_SECONDS },
        ),
        expiresAt,
      })),
    );
    return c.json({ parts });
  });

  routes.post("/:id/complete", async (c) => {
    const library = await requireLibrary(c, pool, "update", "upload");
    const body = await readBody(
      c,
      z.object({
        parts: z
          .array(z.object({ partNumber: z.number().int().positive(), etag: z.string().min(1) }))
          .max(10_000)
          .optional(),
        priority: z.enum(["interactive", "normal", "bulk"]).optional(),
      }),
    );
    const upload = await findUpload(pool, library, readIdParam(c, "upload"));
    const isPerson = requirePrincipal(c).type === "user";
    await finishUpload(services, library, upload, {
      parts: body.parts,
      priority: body.priority ?? (isPerson ? "interactive" : "normal"),
    });
    const video = await findVideo(pool, library.id, upload.video_id);
    if (!video) throw notFound("video");
    return c.json({ video: videoResource(video, env, cdn) });
  });

  routes.delete("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "delete", "upload");
    const upload = await findUpload(pool, library, readIdParam(c, "upload"));
    await cancelUpload(services, library, upload);
    return c.body(null, 204);
  });

  return routes;
}
