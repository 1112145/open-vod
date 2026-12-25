import {
  announceVideoEvent,
  splitIntoParts,
  streamToBuffer,
  uploadTailPrefix,
  type UploadRow,
  uuidv7,
  withTransaction,
} from "@open-vod/core";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { ApiError, readIdParam } from "../http.js";
import { requireLibrary, requirePrincipal } from "../principal.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";
import {
  assertFileSize,
  cancelUpload,
  findUpload,
  finishUpload,
  isNoSuchUpload,
  openUpload,
} from "../uploads.js";

const VERSION = "1.0.0";
const LOCK_SECONDS = 60;
const RENEW_LOCK_MS = 15_000;
/** A client that sends nothing for this long is gone, even if its connection still looks open. */
const IDLE_MS = 45_000;

function readLength(c: Context<ApiHonoEnv>, name: string): number {
  const value = c.req.header(name) ?? "";
  if (!/^\d{1,15}$/.test(value)) {
    throw new ApiError(400, "invalid_request", `${name}: must be a number of bytes`);
  }
  return Number(value);
}

/** "filename bGVzc29uLm1wNA==,title …": names with values in Base64. */
function readMetadata(header = ""): Record<string, string> {
  return Object.fromEntries(
    header
      .split(",")
      .map((pair) => pair.trim().split(" "))
      .filter(([name]) => name)
      .map(([name, value = ""]) => [name!, Buffer.from(value, "base64").toString("utf8")]),
  );
}

const MetadataSchema = z.object({
  filename: z.string().trim().min(1).max(500).default("video"),
  filetype: z.string().trim().max(200).optional(),
  title: z.string().trim().min(1).max(500).optional(),
  videoId: z.uuid().optional(),
});

/**
 * The TUS 1.0 protocol with the extensions "creation" and "termination", on top of the same
 * multipart uploads that browsers use. Whole parts go straight on to the storage. What is left of
 * a request waits in an object of its own, whose name says which part it begins.
 */
export function createTusRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { env, pool, boss, storage } = services;
  const routes = new Hono<ApiHonoEnv>();

  routes.use(async (c, next) => {
    c.header("Tus-Resumable", VERSION);
    c.header("Cache-Control", "no-store");
    if (c.req.method !== "OPTIONS" && c.req.header("Tus-Resumable") !== VERSION) {
      c.header("Tus-Version", VERSION);
      throw new ApiError(412, "unsupported_version", `Tus-Resumable: must be ${VERSION}`);
    }
    await next();
  });

  routes.options("*", (c) => {
    c.header("Tus-Version", VERSION);
    c.header("Tus-Extension", "creation,termination");
    c.header("Tus-Max-Size", String(env.MAX_UPLOAD_SIZE));
    return c.body(null, 204);
  });

  routes.post("/", async (c) => {
    const library = await requireLibrary(c, pool, "create", "upload");
    const fileSize = readLength(c, "Upload-Length");
    if (fileSize === 0) throw new ApiError(400, "invalid_request", "Upload-Length: the file is empty");
    assertFileSize(env, fileSize);
    const parsed = MetadataSchema.safeParse(readMetadata(c.req.header("Upload-Metadata")));
    if (!parsed.success) {
      const { path, message } = parsed.error.issues[0]!;
      throw new ApiError(400, "invalid_request", `Upload-Metadata: ${path.join(".")}: ${message}`);
    }
    const { filename, filetype: contentType, title } = parsed.data;

    let { videoId } = parsed.data;
    if (!videoId) {
      await requireLibrary(c, pool, "create", "video");
      const id = (videoId = uuidv7());
      await withTransaction(pool, async (tx) => {
        await tx.query("INSERT INTO videos (id, library_id, title) VALUES ($1, $2, $3)", [
          id,
          library.id,
          title ?? (filename.replace(/\.[a-z0-9]{2,5}$/i, "") || filename),
        ]);
        await announceVideoEvent(tx, boss, "video.created", { videoId: id });
      });
    }
    const upload = await openUpload(services, library, videoId, { filename, fileSize, contentType });
    c.header("Location", `${env.PUBLIC_API_URL}/tus/${upload.id}`);
    c.header("Open-Vod-Video", videoId);
    return c.body(null, 201);
  });

  /** Where an upload stands: its whole parts, and the beginning of the next one. */
  const readState = async (upload: UploadRow) => {
    const parts = await storage.listParts("private", upload.object_key, upload.s3_upload_id);
    const partNumber = parts.length + 1;
    const tailKey = `${uploadTailPrefix(upload)}${partNumber}`;
    const tail = await storage.headObject("private", tailKey);
    const start = parts.reduce((total, part) => total + part.size, 0);
    return { partNumber, tailKey, tailSize: tail?.contentLength ?? 0, start };
  };

  const requireUsable = (upload: UploadRow): void => {
    if (upload.status === "aborted" || upload.status === "expired") {
      throw new ApiError(410, "upload_not_open", `This upload is already ${upload.status}`);
    }
  };

  // Also answers HEAD.
  routes.get("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "read", "upload");
    const upload = await findUpload(pool, library, readIdParam(c, "upload"));
    requireUsable(upload);
    c.header("Upload-Length", upload.file_size_bytes);
    c.header("Open-Vod-Video", upload.video_id);
    if (upload.status === "completed") {
      c.header("Upload-Offset", upload.file_size_bytes);
    } else {
      const { start, tailSize } = await readState(upload).catch((error: unknown) => {
        // Every byte arrived, but finishing failed halfway. An empty PATCH finishes it.
        if (isNoSuchUpload(error)) return { start: Number(upload.file_size_bytes), tailSize: 0 };
        throw error;
      });
      c.header("Upload-Offset", String(start + tailSize));
    }
    return c.body(null, 200);
  });

  /** Sends the body on to the storage and returns the new offset. */
  const receive = async (
    upload: UploadRow,
    body: ReadableStream<Uint8Array> | null,
    offset: number,
  ): Promise<number> => {
    const fileSize = Number(upload.file_size_bytes);
    const state = await readState(upload);
    if (offset !== state.start + state.tailSize) {
      throw new ApiError(
        409,
        "wrong_offset",
        `Upload-Offset: this upload continues at ${state.start + state.tailSize}`,
      );
    }
    let received = offset;
    let lastByteAt = Date.now();
    let isTooLong = false;
    const reader = body?.getReader();
    const timer = setInterval(() => {
      if (Date.now() - lastByteAt > IDLE_MS) return void reader?.cancel().catch(() => undefined);
      void pool
        .query(
          `UPDATE uploads SET last_activity_at = now(),
             locked_until = now() + make_interval(secs => $2) WHERE id = $1`,
          [upload.id, LOCK_SECONDS],
        )
        .catch(() => undefined);
    }, RENEW_LOCK_MS);

    async function* chunks(): AsyncGenerator<Uint8Array> {
      if (state.tailSize > 0) {
        yield await streamToBuffer((await storage.getObject("private", state.tailKey)).body);
      }
      while (reader) {
        // A connection that breaks ends the request here, and what arrived is kept.
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (done || !value) return;
        lastByteAt = Date.now();
        if (received + value.length > fileSize) {
          isTooLong = true;
          return;
        }
        received += value.length;
        yield value;
      }
    }

    try {
      let { partNumber } = state;
      let stored = state.start;
      for await (const part of splitIntoParts(chunks(), upload.part_size_bytes)) {
        const isWhole =
          part.length === upload.part_size_bytes || stored + part.length === fileSize;
        if (isWhole) {
          await storage.uploadPart(
            "private",
            upload.object_key,
            upload.s3_upload_id,
            partNumber,
            part,
          );
          partNumber += 1;
          stored += part.length;
        } else {
          await storage.putObject("private", `${uploadTailPrefix(upload)}${partNumber}`, part);
        }
      }
    } finally {
      clearInterval(timer);
      await reader?.cancel().catch(() => undefined);
    }
    if (isTooLong) {
      throw new ApiError(413, "request_too_large", "There are more bytes than Upload-Length says");
    }
    return received;
  };

  routes.patch("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "update", "upload");
    if (c.req.header("Content-Type") !== "application/offset+octet-stream") {
      throw new ApiError(
        415,
        "invalid_request",
        "Content-Type: must be application/offset+octet-stream",
      );
    }
    const offset = readLength(c, "Upload-Offset");
    const upload = await findUpload(pool, library, readIdParam(c, "upload"));
    requireUsable(upload);
    const fileSize = Number(upload.file_size_bytes);
    const announced = Number(c.req.header("Content-Length") ?? 0);
    if (offset + announced > fileSize) {
      throw new ApiError(413, "request_too_large", "There are more bytes than Upload-Length says");
    }
    c.header("Open-Vod-Video", upload.video_id);
    if (upload.status === "completed") {
      if (offset !== fileSize) {
        throw new ApiError(409, "wrong_offset", "Upload-Offset: this upload is complete");
      }
      c.header("Upload-Offset", String(fileSize));
      return c.body(null, 204);
    }

    const locked = await pool.query(
      `UPDATE uploads SET last_activity_at = now(),
         locked_until = now() + make_interval(secs => $2)
       WHERE id = $1 AND status = 'open' AND (locked_until IS NULL OR locked_until < now())`,
      [upload.id, LOCK_SECONDS],
    );
    if (!locked.rowCount) {
      throw new ApiError(423, "upload_locked", "Another request is writing to this upload");
    }
    try {
      const received = await receive(upload, c.req.raw.body, offset).catch((error: unknown) => {
        if (isNoSuchUpload(error) && offset === fileSize) return offset;
        throw error;
      });
      if (received === fileSize) {
        const isPerson = requirePrincipal(c).type === "user";
        await finishUpload(services, library, upload, {
          priority: isPerson ? "interactive" : "normal",
        });
        // Nobody needs the beginnings of parts any more, and they go with the video at the latest.
        await storage.deletePrefix("private", uploadTailPrefix(upload)).catch(() => undefined);
      }
      c.header("Upload-Offset", String(received));
      return c.body(null, 204);
    } finally {
      await pool.query("UPDATE uploads SET locked_until = NULL WHERE id = $1", [upload.id]);
    }
  });

  routes.delete("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "delete", "upload");
    const upload = await findUpload(pool, library, readIdParam(c, "upload"));
    await cancelUpload(services, library, upload);
    return c.body(null, 204);
  });

  return routes;
}
