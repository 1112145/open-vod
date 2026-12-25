import type { IncomingMessage } from "node:http";
import {
  FetchJobDataSchema,
  JOB_PRIORITIES,
  MIB,
  OutboundError,
  planParts,
  requestOutbound,
  splitIntoParts,
} from "@open-vod/core";
import { ProcessingError } from "../errors.js";
import type { HandlerContext, JobHandler } from "./context.js";

/** A server that sends nothing for this long is given up. */
const IDLE_TIMEOUT_MS = 60_000;
const MAX_REDIRECTS = 5;
/** Connections that may break before the whole attempt counts as failed. */
const MAX_RECONNECTS = 5;
/** For servers that do not say how large the file is. Enough for 640 GiB. */
const UNKNOWN_SIZE_PART_BYTES = 64 * MIB;

interface Remote {
  /** Null when the server does not say. */
  size: number | null;
  contentType: string;
  chunks: AsyncGenerator<Buffer>;
  close(): void;
}

function refuseAnswer(response: IncomingMessage): void {
  const status = response.statusCode!;
  if (status === 200) return;
  const isTemporary = status >= 500 || status === 408 || status === 429;
  throw new ProcessingError(
    isTemporary ? "fetch_failed" : "fetch_refused",
    `The server of the file answered with ${status}`,
    isTemporary,
  );
}

/** Opens a file on another server and reads it to its end, over several connections if needed. */
async function openRemote(
  url: string,
  { env, signal }: { env: HandlerContext["env"]; signal: AbortSignal },
): Promise<Remote> {
  const connect = async (headers: Record<string, string>) => {
    const idle = new AbortController();
    const timer = setTimeout(() => idle.abort(), IDLE_TIMEOUT_MS);
    const response = await requestOutbound(url, {
      // Compressed bytes could not be continued in the middle.
      headers: { "Accept-Encoding": "identity", ...headers },
      allowedPrivateHosts: env.ALLOWED_PRIVATE_HOSTS,
      maxRedirects: MAX_REDIRECTS,
      signal: AbortSignal.any([signal, idle.signal]),
    }).finally(() => clearTimeout(timer));
    return { response, idle };
  };

  let connection = await connect({});
  const { headers } = connection.response;
  const contentType = headers["content-type"] ?? "application/octet-stream";
  try {
    refuseAnswer(connection.response);
    if (/^text\/html\b/i.test(contentType)) {
      throw new ProcessingError(
        "not_a_file",
        "The address leads to a web page. Use the address of the video file itself",
        false,
      );
    }
  } catch (error) {
    connection.response.destroy();
    throw error;
  }
  const size = headers["content-length"] ? Number(headers["content-length"]) : null;
  // Only a strong ETag promises the same bytes.
  const etag = headers.etag?.startsWith('"') ? headers.etag : null;
  const canContinue = size !== null && etag !== null && headers["accept-ranges"] === "bytes";

  async function* read(): AsyncGenerator<Buffer> {
    let received = 0;
    for (let reconnects = 0; ; reconnects += 1) {
      const { response, idle } = connection;
      let timer = setTimeout(() => idle.abort(), IDLE_TIMEOUT_MS);
      try {
        for await (const chunk of response as AsyncIterable<Buffer>) {
          clearTimeout(timer);
          received += chunk.length;
          yield chunk;
          // Counts the time the server needs, not the time our storage takes.
          timer = setTimeout(() => idle.abort(), IDLE_TIMEOUT_MS);
        }
        if (size === null || received === size) return;
        throw new Error("The connection ended before the file did");
      } catch (error) {
        if (signal.aborted || !canContinue || reconnects >= MAX_RECONNECTS) throw error;
      } finally {
        clearTimeout(timer);
        response.destroy();
      }
      connection = await connect({ Range: `bytes=${received}-`, "If-Range": etag! });
      if (connection.response.statusCode !== 206) {
        connection.response.destroy();
        throw new Error("The file changed while it was fetched");
      }
    }
  }
  return { size, contentType, chunks: read(), close: () => void connection.response.destroy() };
}

/** Copies the source of a video from another server into the private bucket. */
export const handleFetchJob: JobHandler = async (job, _attempt, ctx) => {
  const data = FetchJobDataSchema.parse(job.data);
  const { env, repo, storage } = ctx;
  const { source_url: url } = await repo.requireVersion(data);
  if (!url) return { skipped: "already_done" };

  const tooLarge = (): ProcessingError =>
    new ProcessingError(
      "file_too_large",
      `The file is larger than the limit of ${env.MAX_UPLOAD_SIZE} bytes`,
      false,
    );
  let received = 0;
  let contentType: string;
  let remote: Remote | undefined;
  try {
    remote = await openRemote(url, { env, signal: job.signal });
    contentType = remote.contentType;
    if (remote.size !== null && remote.size > env.MAX_UPLOAD_SIZE) throw tooLarge();
    const partSize = remote.size ? planParts(remote.size).partSizeBytes : UNKNOWN_SIZE_PART_BYTES;
    const { uploadId } = await storage.createMultipartUpload("private", data.sourceKey, {
      contentType,
    });
    try {
      const parts: { partNumber: number; etag: string }[] = [];
      for await (const part of splitIntoParts(remote.chunks, partSize)) {
        received += part.length;
        if (received > env.MAX_UPLOAD_SIZE) throw tooLarge();
        const partNumber = parts.length + 1;
        const etag = await storage.uploadPart("private", data.sourceKey, uploadId, partNumber, part);
        parts.push({ partNumber, etag });
        if (remote.size) await repo.updateJobProgress(data, "fetch", (received / remote.size) * 100);
      }
      if (received === 0) throw new ProcessingError("not_a_file", "The file is empty", false);
      await storage.completeMultipartUpload("private", data.sourceKey, uploadId, parts);
    } catch (error) {
      // The bucket's lifecycle rule removes what is left when this fails too.
      await storage.abortMultipartUpload("private", data.sourceKey, uploadId).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    if (error instanceof ProcessingError) throw error;
    if (error instanceof OutboundError) throw new ProcessingError(error.code, error.message, false);
    const { name, message } = error as Error;
    throw new ProcessingError(
      "fetch_failed",
      name === "AbortError" ? "The server of the file stopped answering" : message,
    );
  } finally {
    remote?.close();
  }

  // Deleting a video removes its files at some time after this one was looked up.
  const isKept = await repo.finishFetch(data, {
    sizeBytes: received,
    contentType,
    priority: data.priority ?? job.priority ?? JOB_PRIORITIES.normal,
  });
  if (!isKept) await storage.deleteObject("private", data.sourceKey);
  return { sizeBytes: received };
};
