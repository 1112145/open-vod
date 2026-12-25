import { createReadStream } from "node:fs";
import http from "node:http";
import https from "node:https";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import type { OpenVodClient, Upload } from "@open-vod/sdk";
import type { SourceFile } from "./scan.js";

const MAX_ATTEMPTS = 5;
const IDLE_TIMEOUT_MS = 60_000;

/** Storage refused a part. */
class StorageError extends Error {
  constructor(readonly status: number) {
    super(`Storage answered with status ${status}`);
  }
}

/** Sends a slice of a file with PUT, straight from disk. */
async function putSlice(
  url: string,
  file: SourceFile,
  start: number,
  length: number,
): Promise<void> {
  const send = url.startsWith("https:") ? https.request : http.request;
  const request = send(url, {
    method: "PUT",
    headers: { "Content-Length": length },
    timeout: IDLE_TIMEOUT_MS,
  });
  request.on("timeout", () => request.destroy(new Error("Storage stopped answering")));
  const status = new Promise<number>((resolve, reject) => {
    request.on("error", reject);
    request.on("response", (response) => {
      response.resume();
      response.on("error", reject);
      response.on("end", () => resolve(response.statusCode ?? 0));
    });
  });
  const sending = pipeline(
    createReadStream(file.absolutePath, { start, end: start + length - 1 }),
    request,
  );
  // Storage may refuse before it has read everything; its answer says more than a broken pipe.
  const [answer, sent] = await Promise.allSettled([status, sending]);
  if (answer.status === "rejected") throw answer.reason;
  if (answer.value < 200 || answer.value > 299) throw new StorageError(answer.value);
  if (sent.status === "rejected") throw sent.reason;
}

function canRetry(error: unknown): boolean {
  if (!(error instanceof StorageError)) return true;
  // 403 is what an expired URL gets, and every attempt has a new one.
  return error.status >= 500 || [403, 408, 429].includes(error.status);
}

export interface UploadContext {
  client: OpenVodClient;
  /** "internal" when the CLI runs next to the storage, inside the server's network. */
  network: "public" | "internal";
  limit: <T>(task: () => Promise<T>) => Promise<T>;
  onProgress?: ((bytes: number) => void) | undefined;
  retryDelayMs?: number | undefined;
}

/** Uploads the parts that are not in storage yet. */
export async function uploadRemainingParts(
  context: UploadContext,
  upload: Upload,
  file: SourceFile,
): Promise<void> {
  const { client, network, limit, onProgress, retryDelayMs = 1000 } = context;
  let failed = false;

  const sendPart = async (partNumber: number): Promise<void> => {
    const start = (partNumber - 1) * upload.partSize;
    const length = Math.min(upload.partSize, file.size - start);
    for (let attempt = 1; ; attempt += 1) {
      if (failed) return;
      try {
        const [part] = await client.uploads.signParts(upload.id, { partNumbers: [partNumber], network });
        await putSlice(part!.url, file, start, length);
        onProgress?.(length);
        return;
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS || !canRetry(error)) {
          failed = true;
          throw error;
        }
        await sleep(retryDelayMs * 2 ** (attempt - 1));
      }
    }
  };

  const remaining =
    upload.remainingPartNumbers ?? Array.from({ length: upload.partCount }, (_, i) => i + 1);
  // Wait for all of them, so nothing still runs in the background when an error is reported.
  const results = await Promise.allSettled(remaining.map((n) => limit(() => sendPart(n))));
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
}
