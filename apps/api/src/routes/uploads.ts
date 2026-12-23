import {
  expectedPartSize,
  JOB_PRIORITIES,
  type LibraryRow,
  lockVideo,
  PART_URL_TTL_SECONDS,
  type QueryExecutor,
  startVersionFromUpload,
  type UploadedPart,
  type UploadRow,
  withTransaction,
} from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { ApiError, notFound, readBody, readIdParam } from "../http.js";
import { requireCan, requireLibrary } from "../principal.js";
import { uploadResource, videoResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";
import { findVideo, restoreStatusWithoutUpload } from "../videos.js";

const MAX_PART_URLS_PER_REQUEST = 100;

const unquote = (etag: string): string => etag.replace(/^"|"$/g, "");

function isNoSuchUpload(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === "NoSuchUpload" || name === "NotFound" || name === "NoSuchKey";
}

async function findUpload(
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

function assertOpen(upload: UploadRow): void {
  if (upload.status !== "open") {
    throw new ApiError(409, "upload_not_open", `This upload is already ${upload.status}`);
  }
}

export function createUploadRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { env, pool, boss, storage, publicStorage, cdn } = services;
  const routes = new Hono<ApiHonoEnv>();

  const touch = async (upload: UploadRow): Promise<void> => {
    await pool.query("UPDATE uploads SET last_activity_at = now() WHERE id = $1", [upload.id]);
  };

  /** What storage holds is the truth about an upload; the API keeps no record of single parts. */
  const listStoredParts = (upload: UploadRow): Promise<UploadedPart[]> =>
    storage.listParts("private", upload.object_key, upload.s3_upload_id);

  routes.get("/:id", async (c) => {
    const library = await requireLibrary(pool, requireCan(c, "read", "upload"));
    const upload = await findUpload(pool, library, readIdParam(c, "upload"));
    if (upload.status !== "open") {
      return c.json({ upload: uploadResource(upload) });
    }
    await touch(upload);
    return c.json({ upload: uploadResource(upload, await listStoredParts(upload)) });
  });

  routes.post("/:id/parts", async (c) => {
    const library = await requireLibrary(pool, requireCan(c, "update", "upload"));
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
    const principal = requireCan(c, "update", "upload");
    const library = await requireLibrary(pool, principal);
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

    const respond = async () => {
      const video = await findVideo(pool, library.id, upload.video_id);
      if (!video) throw notFound("video");
      return c.json({ video: videoResource(video, env, cdn) });
    };
    // Asking twice is fine: a client may not have seen the first answer.
    if (upload.status === "completed") return respond();
    assertOpen(upload);

    let stored: UploadedPart[] | null;
    try {
      stored = await listStoredParts(upload);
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
      const claimed = body.parts && new Map(body.parts.map((p) => [p.partNumber, p.etag]));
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

    const priority =
      JOB_PRIORITIES[body.priority ?? (principal.type === "user" ? "interactive" : "normal")];
    await withTransaction(pool, async (tx) => {
      const video = await lockVideo(tx, upload.video_id, library.id);
      if (!video) throw notFound("video");
      const current = await tx.query<UploadRow>(
        "SELECT * FROM uploads WHERE id = $1 AND status = 'open' FOR UPDATE",
        [upload.id],
      );
      const open = current.rows[0];
      if (!open) return; // A parallel request got here first.
      await startVersionFromUpload(tx, boss, { video, upload: open, priority });
    });
    return respond();
  });

  routes.delete("/:id", async (c) => {
    const library = await requireLibrary(pool, requireCan(c, "delete", "upload"));
    const upload = await findUpload(pool, library, readIdParam(c, "upload"));
    if (upload.status === "aborted") return c.body(null, 204);
    assertOpen(upload);
    await storage
      .abortMultipartUpload("private", upload.object_key, upload.s3_upload_id)
      .catch((error: unknown) => {
        if (!isNoSuchUpload(error)) throw error;
      });
    await withTransaction(pool, async (tx) => {
      const video = await lockVideo(tx, upload.video_id, library.id);
      const res = await tx.query(
        "UPDATE uploads SET status = 'aborted', aborted_at = now() WHERE id = $1 AND status = 'open'",
        [upload.id],
      );
      if (video && res.rowCount) await restoreStatusWithoutUpload(tx, video.id);
    });
    return c.body(null, 204);
  });

  return routes;
}
