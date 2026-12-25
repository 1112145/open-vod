import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { StorageBucket, S3StorageConfig } from "./types.js";
import type {
  CompletedPart,
  CompleteMultipartUploadResult,
  CreateMultipartUploadOptions,
  DeletePrefixResult,
  GetObjectOptions,
  GetObjectResult,
  HeadObjectResult,
  MultipartUpload,
  PresignGetObjectOptions,
  PresignPartUploadOptions,
  PutObjectOptions,
  PutObjectResult,
  ObjectStorage,
  StorageObjectBody,
  UploadedPart,
} from "./types.js";
import {
  assertNonEmptyString,
  assertValidEndpointUrl,
  normalizeBodyToReadable,
} from "./utils.js";

const DEFAULT_PRESIGN_EXPIRY_SECONDS = 3600;
const MAX_MULTIPART_PART_NUMBER = 10_000;
const S3_DELETE_BATCH_SIZE = 1000;

function assertValidPartNumber(partNumber: number): number {
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_MULTIPART_PART_NUMBER) {
    throw new RangeError(
      `partNumber must be an integer between 1 and ${MAX_MULTIPART_PART_NUMBER}, received ${partNumber}`,
    );
  }
  return partNumber;
}

function resolveExpiresIn(expiresInSeconds?: number): number {
  const value = expiresInSeconds ?? DEFAULT_PRESIGN_EXPIRY_SECONDS;
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`expiresInSeconds must be a positive number, received ${value}`);
  }
  return Math.floor(value);
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const err = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  if (err.$metadata?.httpStatusCode === 404) {
    return true;
  }
  return err.name === "NotFound" || err.name === "NoSuchKey";
}

/** Creates a configured AWS SDK v3 S3Client with browser-compatible checksum settings. */
export function createS3Client(
  config: Pick<
    S3StorageConfig,
    "endpoint" | "region" | "accessKeyId" | "secretAccessKey" | "forcePathStyle"
  >,
): S3Client {
  assertValidEndpointUrl(config.endpoint);
  const region = assertNonEmptyString(config.region, "S3_REGION");
  const accessKeyId = assertNonEmptyString(config.accessKeyId, "S3_ACCESS_KEY_ID");
  const secretAccessKey = assertNonEmptyString(config.secretAccessKey, "S3_SECRET_ACCESS_KEY");

  return new S3Client({
    endpoint: config.endpoint,
    region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    // Newer AWS SDK versions emit CRC checksum query parameters on presigned PUT URLs by
    // default, which browser multipart uploads and S3-compatible stores reject.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

/**
 * Single S3-compatible storage driver built on AWS SDK v3.
 * Supports Cloudflare R2, AWS S3, Garage, SeaweedFS, and other S3-compatible stores.
 */
export class S3StorageDriver implements ObjectStorage {
  readonly driver = "s3" as const;
  readonly buckets: Readonly<Record<StorageBucket, string>>;
  readonly client: S3Client;

  constructor(config: S3StorageConfig, client?: S3Client) {
    assertValidEndpointUrl(config.endpoint);
    assertNonEmptyString(config.region, "S3_REGION");
    assertNonEmptyString(config.accessKeyId, "S3_ACCESS_KEY_ID");
    assertNonEmptyString(config.secretAccessKey, "S3_SECRET_ACCESS_KEY");
    const privateBucket = assertNonEmptyString(config.privateBucket, "S3_BUCKET_PRIVATE");
    const mediaBucket = assertNonEmptyString(config.mediaBucket, "S3_BUCKET_MEDIA");

    this.buckets = {
      private: privateBucket,
      media: mediaBucket,
    };

    this.client = client ?? createS3Client(config);
  }

  resolveBucket(bucket: StorageBucket): string {
    return this.buckets[bucket];
  }

  async createMultipartUpload(
    bucket: StorageBucket,
    key: string,
    options: CreateMultipartUploadOptions = {},
  ): Promise<MultipartUpload> {
    const validKey = assertNonEmptyString(key, "Storage key");
    const res = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.resolveBucket(bucket),
        Key: validKey,
        ...(options.contentType !== undefined ? { ContentType: options.contentType } : {}),
        ...(options.metadata !== undefined ? { Metadata: options.metadata } : {}),
      }),
    );

    if (!res.UploadId) {
      throw new Error(`Storage returned no UploadId for key "${validKey}"`);
    }

    return {
      uploadId: res.UploadId,
      bucket,
      key: validKey,
    };
  }

  async presignPartUpload(
    bucket: StorageBucket,
    key: string,
    uploadId: string,
    partNumber: number,
    options: PresignPartUploadOptions = {},
  ): Promise<string> {
    const validKey = assertNonEmptyString(key, "Storage key");
    const validUploadId = assertNonEmptyString(uploadId, "uploadId");
    const validPartNumber = assertValidPartNumber(partNumber);
    const expiresIn = resolveExpiresIn(options.expiresInSeconds);

    return getSignedUrl(
      this.client,
      new UploadPartCommand({
        Bucket: this.resolveBucket(bucket),
        Key: validKey,
        UploadId: validUploadId,
        PartNumber: validPartNumber,
      }),
      { expiresIn },
    );
  }

  async uploadPart(
    bucket: StorageBucket,
    key: string,
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ): Promise<string> {
    const res = await this.client.send(
      new UploadPartCommand({
        Bucket: this.resolveBucket(bucket),
        Key: assertNonEmptyString(key, "Storage key"),
        UploadId: assertNonEmptyString(uploadId, "uploadId"),
        PartNumber: assertValidPartNumber(partNumber),
        Body: body,
      }),
    );
    if (!res.ETag) throw new Error(`Storage returned no ETag for a part of "${key}"`);
    return res.ETag;
  }

  async listParts(
    bucket: StorageBucket,
    key: string,
    uploadId: string,
  ): Promise<UploadedPart[]> {
    const validKey = assertNonEmptyString(key, "Storage key");
    const validUploadId = assertNonEmptyString(uploadId, "uploadId");
    const resolvedBucket = this.resolveBucket(bucket);

    const parts: UploadedPart[] = [];
    let partNumberMarker: string | undefined;

    do {
      const res = await this.client.send(
        new ListPartsCommand({
          Bucket: resolvedBucket,
          Key: validKey,
          UploadId: validUploadId,
          ...(partNumberMarker !== undefined ? { PartNumberMarker: partNumberMarker } : {}),
        }),
      );

      for (const part of res.Parts ?? []) {
        if (part.PartNumber !== undefined && part.ETag !== undefined) {
          parts.push({
            partNumber: part.PartNumber,
            etag: part.ETag,
            size: part.Size ?? 0,
          });
        }
      }

      if (res.IsTruncated && res.NextPartNumberMarker !== undefined) {
        partNumberMarker = String(res.NextPartNumberMarker);
      } else {
        partNumberMarker = undefined;
      }
    } while (partNumberMarker !== undefined);

    return parts.sort((a, b) => a.partNumber - b.partNumber);
  }

  async completeMultipartUpload(
    bucket: StorageBucket,
    key: string,
    uploadId: string,
    parts: readonly CompletedPart[],
  ): Promise<CompleteMultipartUploadResult> {
    const validKey = assertNonEmptyString(key, "Storage key");
    const validUploadId = assertNonEmptyString(uploadId, "uploadId");
    if (parts.length === 0) {
      throw new Error("completeMultipartUpload requires at least one part");
    }

    const sortedParts = [...parts]
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((part) => ({
        PartNumber: assertValidPartNumber(part.partNumber),
        ETag: assertNonEmptyString(part.etag, "part.etag"),
      }));

    const res = await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.resolveBucket(bucket),
        Key: validKey,
        UploadId: validUploadId,
        MultipartUpload: { Parts: sortedParts },
      }),
    );

    return {
      ...(res.ETag !== undefined ? { etag: res.ETag } : {}),
      ...(res.Location !== undefined ? { location: res.Location } : {}),
    };
  }

  async abortMultipartUpload(
    bucket: StorageBucket,
    key: string,
    uploadId: string,
  ): Promise<void> {
    const validKey = assertNonEmptyString(key, "Storage key");
    const validUploadId = assertNonEmptyString(uploadId, "uploadId");

    await this.client.send(
      new AbortMultipartUploadCommand({
        Bucket: this.resolveBucket(bucket),
        Key: validKey,
        UploadId: validUploadId,
      }),
    );
  }

  async putObject(
    bucket: StorageBucket,
    key: string,
    body: StorageObjectBody,
    options: PutObjectOptions = {},
  ): Promise<PutObjectResult> {
    const validKey = assertNonEmptyString(key, "Storage key");
    const res = await this.client.send(
      new PutObjectCommand({
        Bucket: this.resolveBucket(bucket),
        Key: validKey,
        Body: body,
        ...(options.contentType !== undefined ? { ContentType: options.contentType } : {}),
        ...(options.cacheControl !== undefined ? { CacheControl: options.cacheControl } : {}),
        ...(options.contentLength !== undefined ? { ContentLength: options.contentLength } : {}),
        ...(options.metadata !== undefined ? { Metadata: options.metadata } : {}),
      }),
    );

    return {
      ...(res.ETag !== undefined ? { etag: res.ETag } : {}),
    };
  }

  async getObject(
    bucket: StorageBucket,
    key: string,
    options: GetObjectOptions = {},
  ): Promise<GetObjectResult> {
    const validKey = assertNonEmptyString(key, "Storage key");
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.resolveBucket(bucket),
        Key: validKey,
        ...(options.range !== undefined ? { Range: options.range } : {}),
      }),
    );

    if (!res.Body) {
      throw new Error(`Storage returned an empty body for key "${validKey}"`);
    }

    return {
      body: normalizeBodyToReadable(res.Body),
      ...(res.ContentLength !== undefined ? { contentLength: res.ContentLength } : {}),
      ...(res.ContentType !== undefined ? { contentType: res.ContentType } : {}),
      ...(res.ETag !== undefined ? { etag: res.ETag } : {}),
      ...(res.CacheControl !== undefined ? { cacheControl: res.CacheControl } : {}),
    };
  }

  async headObject(bucket: StorageBucket, key: string): Promise<HeadObjectResult | null> {
    const validKey = assertNonEmptyString(key, "Storage key");
    try {
      const res = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.resolveBucket(bucket),
          Key: validKey,
        }),
      );
      return {
        ...(res.ContentLength !== undefined ? { contentLength: res.ContentLength } : {}),
        ...(res.ContentType !== undefined ? { contentType: res.ContentType } : {}),
        ...(res.ETag !== undefined ? { etag: res.ETag } : {}),
        ...(res.CacheControl !== undefined ? { cacheControl: res.CacheControl } : {}),
      };
    } catch (error) {
      if (isNotFoundError(error)) {
        return null;
      }
      throw error;
    }
  }

  async presignGetObject(
    bucket: StorageBucket,
    key: string,
    options: PresignGetObjectOptions = {},
  ): Promise<string> {
    const validKey = assertNonEmptyString(key, "Storage key");
    const expiresIn = resolveExpiresIn(options.expiresInSeconds);

    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.resolveBucket(bucket),
        Key: validKey,
        ...(options.responseContentType !== undefined
          ? { ResponseContentType: options.responseContentType }
          : {}),
        ...(options.responseContentDisposition !== undefined
          ? { ResponseContentDisposition: options.responseContentDisposition }
          : {}),
      }),
      { expiresIn },
    );
  }

  async deleteObject(bucket: StorageBucket, key: string): Promise<void> {
    const validKey = assertNonEmptyString(key, "Storage key");
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.resolveBucket(bucket),
        Key: validKey,
      }),
    );
  }

  async deletePrefix(bucket: StorageBucket, prefix: string): Promise<DeletePrefixResult> {
    const validPrefix = assertNonEmptyString(prefix, "Storage prefix");
    const resolvedBucket = this.resolveBucket(bucket);

    let deletedCount = 0;
    let continuationToken: string | undefined;

    do {
      const listRes = await this.client.send(
        new ListObjectsV2Command({
          Bucket: resolvedBucket,
          Prefix: validPrefix,
          MaxKeys: S3_DELETE_BATCH_SIZE,
          ...(continuationToken !== undefined ? { ContinuationToken: continuationToken } : {}),
        }),
      );

      const keys = (listRes.Contents ?? [])
        .map((item) => item.Key)
        .filter((k): k is string => k !== undefined && k.length > 0);

      if (keys.length > 0) {
        for (let i = 0; i < keys.length; i += S3_DELETE_BATCH_SIZE) {
          const chunk = keys.slice(i, i + S3_DELETE_BATCH_SIZE);
          const deleteRes = await this.client.send(
            new DeleteObjectsCommand({
              Bucket: resolvedBucket,
              Delete: {
                Objects: chunk.map((Key) => ({ Key })),
                Quiet: true,
              },
            }),
          );

          if (deleteRes.Errors && deleteRes.Errors.length > 0) {
            const failures = deleteRes.Errors.map(
              (err) => `${err.Key ?? "unknown"} (${err.Code ?? "Error"}: ${err.Message ?? ""})`,
            ).join("; ");
            throw new Error(
              `Failed to delete ${deleteRes.Errors.length} object(s) under prefix "${validPrefix}": ${failures}`,
            );
          }

          deletedCount += chunk.length;
        }
      }

      continuationToken = listRes.IsTruncated ? listRes.NextContinuationToken : undefined;
    } while (continuationToken !== undefined);

    return { deletedCount };
  }

  destroy(): void {
    this.client.destroy();
  }
}
