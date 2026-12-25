import type { Readable } from "node:stream";
import type { StorageDriver as StorageDriverName } from "../schemas.js";

/** Logical bucket roles used across open-vod. */
export type StorageBucket = "private" | "media";

/** Validated configuration for the S3-compatible storage driver. */
export interface S3StorageConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  privateBucket: string;
  mediaBucket: string;
  forcePathStyle: boolean;
}

export type StorageObjectBody = Uint8Array | Buffer | string | Readable;

export interface CreateMultipartUploadOptions {
  contentType?: string;
  metadata?: Record<string, string>;
}

export interface MultipartUpload {
  uploadId: string;
  bucket: StorageBucket;
  key: string;
}

export interface PresignPartUploadOptions {
  expiresInSeconds?: number;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

export interface CompletedPart {
  partNumber: number;
  etag: string;
}

export interface CompleteMultipartUploadResult {
  etag?: string;
  location?: string;
}

export interface PutObjectOptions {
  contentType?: string;
  cacheControl?: string;
  contentLength?: number;
  metadata?: Record<string, string>;
}

export interface PutObjectResult {
  etag?: string;
}

export interface GetObjectOptions {
  range?: string;
}

export interface GetObjectResult {
  body: Readable;
  contentLength?: number;
  contentType?: string;
  etag?: string;
  cacheControl?: string;
}

export interface HeadObjectResult {
  contentLength?: number;
  contentType?: string;
  etag?: string;
  cacheControl?: string;
}

export interface PresignGetObjectOptions {
  expiresInSeconds?: number;
  responseContentType?: string;
  responseContentDisposition?: string;
}

export interface DeletePrefixResult {
  deletedCount: number;
}

/** Provider-agnostic object storage contract used by the API and worker. */
export interface ObjectStorage {
  readonly driver: StorageDriverName;
  readonly buckets: Readonly<Record<StorageBucket, string>>;

  resolveBucket(bucket: StorageBucket): string;

  createMultipartUpload(
    bucket: StorageBucket,
    key: string,
    options?: CreateMultipartUploadOptions,
  ): Promise<MultipartUpload>;

  presignPartUpload(
    bucket: StorageBucket,
    key: string,
    uploadId: string,
    partNumber: number,
    options?: PresignPartUploadOptions,
  ): Promise<string>;

  /** Returns the ETag of the part. */
  uploadPart(
    bucket: StorageBucket,
    key: string,
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ): Promise<string>;

  listParts(bucket: StorageBucket, key: string, uploadId: string): Promise<UploadedPart[]>;

  completeMultipartUpload(
    bucket: StorageBucket,
    key: string,
    uploadId: string,
    parts: readonly CompletedPart[],
  ): Promise<CompleteMultipartUploadResult>;

  abortMultipartUpload(bucket: StorageBucket, key: string, uploadId: string): Promise<void>;

  putObject(
    bucket: StorageBucket,
    key: string,
    body: StorageObjectBody,
    options?: PutObjectOptions,
  ): Promise<PutObjectResult>;

  getObject(
    bucket: StorageBucket,
    key: string,
    options?: GetObjectOptions,
  ): Promise<GetObjectResult>;

  headObject(bucket: StorageBucket, key: string): Promise<HeadObjectResult | null>;

  presignGetObject(
    bucket: StorageBucket,
    key: string,
    options?: PresignGetObjectOptions,
  ): Promise<string>;

  deleteObject(bucket: StorageBucket, key: string): Promise<void>;

  deletePrefix(bucket: StorageBucket, prefix: string): Promise<DeletePrefixResult>;

  destroy(): void;
}
