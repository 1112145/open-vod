import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { AppEnv } from "@open-vod/core";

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

export function createS3Client(env: Pick<
  AppEnv,
  "S3_ENDPOINT" | "S3_REGION" | "S3_ACCESS_KEY_ID" | "S3_SECRET_ACCESS_KEY" | "S3_FORCE_PATH_STYLE"
>): S3Client {
  return new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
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
    await this.client.send(
      new CopyObjectCommand({
        Bucket: params.destinationBucket,
        CopySource: encodeCopySource(params.sourceBucket, params.sourceKey),
        Key: params.destinationKey,
        MetadataDirective: "REPLACE",
        ContentType: params.contentType ?? "application/octet-stream",
        ...(params.cacheControl !== undefined ? { CacheControl: params.cacheControl } : {}),
      }),
    );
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
