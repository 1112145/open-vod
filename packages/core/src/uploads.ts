import type { UploadRow } from "./db/types.js";
import { MIB } from "./units.js";

export const MAX_UPLOAD_PARTS = 10_000;
export const MIN_PART_SIZE_BYTES = 16 * MIB;
/** How long a presigned part URL works. */
export const PART_URL_TTL_SECONDS = 3600;

export interface PartPlan {
  partSizeBytes: number;
  partCount: number;
}

/**
 * Chooses the part size of a multipart upload. R2 requires every part except the last to have
 * the same size, so the size is fixed when the upload is opened.
 */
export function planParts(fileSizeBytes: number): PartPlan {
  if (!Number.isSafeInteger(fileSizeBytes) || fileSizeBytes <= 0) {
    throw new RangeError("fileSizeBytes must be a positive integer");
  }
  const smallestAllowed = Math.ceil(fileSizeBytes / MAX_UPLOAD_PARTS);
  const partSizeBytes = Math.max(MIN_PART_SIZE_BYTES, Math.ceil(smallestAllowed / MIB) * MIB);
  return { partSizeBytes, partCount: Math.ceil(fileSizeBytes / partSizeBytes) };
}

/** Where a TUS upload keeps the beginning of a part that is not whole yet. */
export const uploadTailPrefix = (upload: Pick<UploadRow, "object_key">): string =>
  `${upload.object_key}.tail-`;

/** Cuts a stream into parts of exactly this size, except for the last one. */
export async function* splitIntoParts(
  chunks: AsyncIterable<Uint8Array>,
  partSizeBytes: number,
): AsyncGenerator<Buffer> {
  let pending: Uint8Array[] = [];
  let size = 0;
  for await (let chunk of chunks) {
    while (size + chunk.length >= partSizeBytes) {
      const head = chunk.subarray(0, partSizeBytes - size);
      chunk = chunk.subarray(head.length);
      const part = Buffer.concat([...pending, head]);
      pending = [];
      size = 0;
      yield part;
    }
    if (chunk.length > 0) {
      pending.push(chunk);
      size += chunk.length;
    }
  }
  if (size > 0) yield Buffer.concat(pending);
}

/** The size each part must have, so a truncated part is found before the upload is completed. */
export function expectedPartSize(
  partNumber: number,
  plan: PartPlan,
  fileSizeBytes: number,
): number {
  return partNumber < plan.partCount
    ? plan.partSizeBytes
    : fileSizeBytes - plan.partSizeBytes * (plan.partCount - 1);
}
