import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  type CompletedPart,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
  UploadPartCommand,
  UploadPartCopyCommand,
} from "@aws-sdk/client-s3";
import { MIB } from "@open-vod/core";

/** Files above this size are sent in parts: S3 takes at most 5 GiB in one request. */
const MULTIPART_THRESHOLD_BYTES = 256 * MIB;
const UPLOAD_PART_BYTES = 64 * MIB;
const COPY_PART_BYTES = 512 * MIB;
const MAX_PARTS = 10_000;
const PART_CONCURRENCY = 3;

export interface PutObjectParams {
  bucket: string;
  key: string;
  body: Uint8Array | Buffer | string;
  contentType?: string | undefined;
  cacheControl?: string | undefined;
}

export interface UploadFileParams {
  bucket: string;
  key: string;
  filePath: string;
  contentType?: string | undefined;
  cacheControl?: string | undefined;
}

export interface CopyObjectParams {
  sourceBucket: string;
  sourceKey: string;
  destinationBucket: string;
  destinationKey: string;
  sizeBytes: number;
  contentType?: string | undefined;
  cacheControl?: string | undefined;
}

export interface ObjectStore {
  putObject(params: PutObjectParams): Promise<void>;
  uploadFile(params: UploadFileParams): Promise<void>;
  downloadFile(params: { bucket: string; key: string; filePath: string }): Promise<void>;
  getObjectBytes(params: { bucket: string; key: string }): Promise<Uint8Array>;
  listKeys(params: { bucket: string; prefix: string }): Promise<string[]>;
  copyObject(params: CopyObjectParams): Promise<void>;
  deleteKeys(params: { bucket: string; keys: string[] }): Promise<void>;
  deletePrefix(params: { bucket: string; prefix: string }): Promise<number>;
}

function encodeCopySource(bucket: string, key: string): string {
  const encodedKey = key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${bucket}/${encodedKey}`;
}

/** S3-compatible object store adapter backed by AWS SDK v3. */
export class S3ObjectStore implements ObjectStore {
  constructor(private readonly client: S3Client) {}

  async putObject(params: PutObjectParams): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: params.bucket,
        Key: params.key,
        Body: params.body,
        ...(params.contentType !== undefined ? { ContentType: params.contentType } : {}),
        ...(params.cacheControl !== undefined ? { CacheControl: params.cacheControl } : {}),
      }),
    );
  }

  async uploadFile(params: UploadFileParams): Promise<void> {
    const { size } = await stat(params.filePath);
    if (size > MULTIPART_THRESHOLD_BYTES) {
      await this.sendInParts(params, size, UPLOAD_PART_BYTES, async (part) => {
        const res = await this.client.send(
          new UploadPartCommand({
            Bucket: params.bucket,
            Key: params.key,
            UploadId: part.uploadId,
            PartNumber: part.partNumber,
            Body: createReadStream(params.filePath, { start: part.start, end: part.end }),
            ContentLength: part.end - part.start + 1,
          }),
        );
        return res.ETag;
      });
      return;
    }
    await this.client.send(
      new PutObjectCommand({
        Bucket: params.bucket,
        Key: params.key,
        Body: createReadStream(params.filePath),
        ContentLength: size,
        ...(params.contentType !== undefined ? { ContentType: params.contentType } : {}),
        ...(params.cacheControl !== undefined ? { CacheControl: params.cacheControl } : {}),
      }),
    );
  }

  async downloadFile(params: { bucket: string; key: string; filePath: string }): Promise<void> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: params.bucket, Key: params.key }),
    );
    if (!res.Body) {
      throw new Error(`Empty S3 body for ${params.bucket}/${params.key}`);
    }
    await pipeline(res.Body as Readable, createWriteStream(params.filePath));
  }

  async getObjectBytes(params: { bucket: string; key: string }): Promise<Uint8Array> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: params.bucket, Key: params.key }),
    );
    if (!res.Body) {
      throw new Error(`Empty S3 body for ${params.bucket}/${params.key}`);
    }
    return res.Body.transformToByteArray();
  }

  async listKeys(params: { bucket: string; prefix: string }): Promise<string[]> {
    const keys: string[] = [];
    let continuationToken: string | undefined;

    do {
      const res = await this.client.send(
        new ListObjectsV2Command({
          Bucket: params.bucket,
          Prefix: params.prefix,
          ...(continuationToken !== undefined ? { ContinuationToken: continuationToken } : {}),
        }),
      );
      for (const obj of res.Contents ?? []) {
        if (obj.Key !== undefined) {
          keys.push(obj.Key);
        }
      }
      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken !== undefined);

    return keys;
  }

  async copyObject(params: CopyObjectParams): Promise<void> {
    const copySource = encodeCopySource(params.sourceBucket, params.sourceKey);
    if (params.sizeBytes > MULTIPART_THRESHOLD_BYTES) {
      const target = {
        bucket: params.destinationBucket,
        key: params.destinationKey,
        contentType: params.contentType,
        cacheControl: params.cacheControl,
      };
      await this.sendInParts(target, params.sizeBytes, COPY_PART_BYTES, async (part) => {
        const res = await this.client.send(
          new UploadPartCopyCommand({
            Bucket: target.bucket,
            Key: target.key,
            UploadId: part.uploadId,
            PartNumber: part.partNumber,
            CopySource: copySource,
            CopySourceRange: `bytes=${part.start}-${part.end}`,
          }),
        );
        return res.CopyPartResult?.ETag;
      });
      return;
    }
    await this.client.send(
      new CopyObjectCommand({
        Bucket: params.destinationBucket,
        CopySource: copySource,
        Key: params.destinationKey,
        MetadataDirective: "REPLACE",
        ContentType: params.contentType ?? "application/octet-stream",
        ...(params.cacheControl !== undefined ? { CacheControl: params.cacheControl } : {}),
      }),
    );
  }

  private async sendInParts(
    target: Omit<UploadFileParams, "filePath">,
    sizeBytes: number,
    minPartBytes: number,
    sendPart: (part: {
      uploadId: string;
      partNumber: number;
      start: number;
      end: number;
    }) => Promise<string | undefined>,
  ): Promise<void> {
    const object = { Bucket: target.bucket, Key: target.key };
    const { UploadId: uploadId } = await this.client.send(
      new CreateMultipartUploadCommand({
        ...object,
        ContentType: target.contentType ?? "application/octet-stream",
        ...(target.cacheControl !== undefined ? { CacheControl: target.cacheControl } : {}),
      }),
    );
    if (!uploadId) throw new Error(`Storage returned no upload ID for ${target.key}`);

    try {
      const partBytes = Math.max(minPartBytes, Math.ceil(sizeBytes / MAX_PARTS / MIB) * MIB);
      const parts: CompletedPart[] = Array.from(
        { length: Math.ceil(sizeBytes / partBytes) },
        (_, index) => ({ PartNumber: index + 1 }),
      );
      await mapLimit(parts, PART_CONCURRENCY, async (part) => {
        const start = (part.PartNumber! - 1) * partBytes;
        const etag = await sendPart({
          uploadId,
          partNumber: part.PartNumber!,
          start,
          end: Math.min(start + partBytes, sizeBytes) - 1,
        });
        if (!etag) throw new Error(`Storage returned no ETag for a part of ${target.key}`);
        part.ETag = etag;
      });
      await this.client.send(
        new CompleteMultipartUploadCommand({
          ...object,
          UploadId: uploadId,
          MultipartUpload: { Parts: parts },
        }),
      );
    } catch (error) {
      await this.client
        .send(new AbortMultipartUploadCommand({ ...object, UploadId: uploadId }))
        .catch(() => {});
      throw error;
    }
  }

  async deleteKeys(params: { bucket: string; keys: string[] }): Promise<void> {
    if (params.keys.length === 0) return;

    const batchSize = 1000;
    for (let i = 0; i < params.keys.length; i += batchSize) {
      const chunk = params.keys.slice(i, i + batchSize);
      const res = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: params.bucket,
          Delete: {
            Objects: chunk.map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
      );
      if (res.Errors && res.Errors.length > 0) {
        const first = res.Errors[0];
        throw new Error(
          `Failed to delete objects from ${params.bucket}: ${first?.Key ?? "unknown"} (${first?.Message ?? first?.Code ?? "error"})`,
        );
      }
    }
  }

  async deletePrefix(params: { bucket: string; prefix: string }): Promise<number> {
    const keys = await this.listKeys(params);
    await this.deleteKeys({ bucket: params.bucket, keys });
    return keys.length;
  }
}

export interface StagedEntry {
  relativeKey: string;
  stagedKey: string;
  targetKey: string;
  sizeBytes: number;
  contentType?: string | undefined;
  cacheControl?: string | undefined;
}

export interface StagedWriteOptions {
  contentType?: string | undefined;
  cacheControl?: string | undefined;
}

async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const item = items[nextIndex++];
        if (item !== undefined) {
          await fn(item);
        }
      }
    }),
  );
}

/**
 * Stages all job outputs under a temporary prefix and atomically commits them
 * to the target prefix at the end. Sweeps all attempt staging prefixes on commit
 * so re-runs after a hard crash leave zero partial or orphaned output.
 */
export class StagedOutputSession {
  readonly attemptPrefix: string;
  private readonly entries = new Map<string, StagedEntry>();
  private committed = false;

  constructor(
    private readonly store: ObjectStore,
    readonly bucket: string,
    readonly stagingBasePrefix: string,
    attemptId: string,
    readonly targetPrefix: string,
  ) {
    this.attemptPrefix = `${stagingBasePrefix}${attemptId}/`;
  }

  async putObject(
    relativeKey: string,
    body: Uint8Array | Buffer | string,
    options: StagedWriteOptions = {},
  ): Promise<string> {
    const normalized = relativeKey.replace(/^\/+/, "");
    const stagedKey = `${this.attemptPrefix}${normalized}`;
    const targetKey = `${this.targetPrefix}${normalized}`;
    await this.store.putObject({
      bucket: this.bucket,
      key: stagedKey,
      body,
      contentType: options.contentType,
      cacheControl: options.cacheControl,
    });
    this.entries.set(normalized, {
      relativeKey: normalized,
      stagedKey,
      targetKey,
      sizeBytes: Buffer.byteLength(body),
      contentType: options.contentType,
      cacheControl: options.cacheControl,
    });
    return targetKey;
  }

  async uploadFile(
    relativeKey: string,
    filePath: string,
    options: StagedWriteOptions = {},
  ): Promise<string> {
    const normalized = relativeKey.replace(/^\/+/, "");
    const stagedKey = `${this.attemptPrefix}${normalized}`;
    const targetKey = `${this.targetPrefix}${normalized}`;
    await this.store.uploadFile({
      bucket: this.bucket,
      key: stagedKey,
      filePath,
      contentType: options.contentType,
      cacheControl: options.cacheControl,
    });
    this.entries.set(normalized, {
      relativeKey: normalized,
      stagedKey,
      targetKey,
      sizeBytes: (await stat(filePath)).size,
      contentType: options.contentType,
      cacheControl: options.cacheControl,
    });
    return targetKey;
  }

  /**
   * Commits staged objects to the final target prefix and sweeps the base staging prefix.
   * Any stale target objects from an interrupted earlier commit are cleared before copying.
   */
  async commit(concurrency = 8): Promise<string[]> {
    const entries = [...this.entries.values()];
    await this.store.deletePrefix({
      bucket: this.bucket,
      prefix: this.targetPrefix,
    });

    await mapLimit(entries, concurrency, async (entry) => {
      await this.store.copyObject({
        sourceBucket: this.bucket,
        sourceKey: entry.stagedKey,
        destinationBucket: this.bucket,
        destinationKey: entry.targetKey,
        sizeBytes: entry.sizeBytes,
        contentType: entry.contentType,
        cacheControl: entry.cacheControl,
      });
    });

    await this.store.deletePrefix({
      bucket: this.bucket,
      prefix: this.stagingBasePrefix,
    });

    this.committed = true;
    return entries.map((entry) => entry.targetKey);
  }

  /** Cleans up this attempt's temporary prefix when a job fails before commit. */
  async abortAttempt(): Promise<void> {
    if (this.committed) return;
    await this.store.deletePrefix({
      bucket: this.bucket,
      prefix: this.attemptPrefix,
    });
  }
}

export async function runWithStagingPrefix<T>(
  session: StagedOutputSession,
  fn: (staging: StagedOutputSession) => Promise<T>,
): Promise<{ result: T; committedKeys: string[] }> {
  try {
    const result = await fn(session);
    const committedKeys = await session.commit();
    return { result, committedKeys };
  } catch (error) {
    await session.abortAttempt().catch(() => {});
    throw error;
  }
}
