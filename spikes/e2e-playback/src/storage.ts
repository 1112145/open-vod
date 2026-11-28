import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { config } from "./config.js";

export const s3 = new S3Client({
  endpoint: config.s3.endpoint,
  region: config.s3.region,
  forcePathStyle: config.s3.forcePathStyle,
  credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey },
  // Newer SDK versions add CRC checksums by default. On presigned part URLs those become query
  // parameters a browser upload cannot satisfy, and some S3-compatible stores reject them.
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

const MiB = 1024 * 1024;
export const IMMUTABLE = "public, max-age=31536000, immutable";

/** Every part except the last has the same size, which R2 requires. S3 allows at most 10,000 parts. */
export function partSizeFor(size: number, minPartMiB = config.minPartMiB): number {
  const neededMiB = Math.ceil(size / 10_000 / MiB);
  return Math.max(minPartMiB, neededMiB) * MiB;
}

export const sourceKey = (videoId: string) => `sources/${videoId}/original`;

export async function startUpload(videoId: string, size: number, contentType: string) {
  const Bucket = config.s3.privateBucket;
  const Key = sourceKey(videoId);
  const partSize = partSizeFor(size);
  const partCount = Math.max(1, Math.ceil(size / partSize));
  const { UploadId } = await s3.send(new CreateMultipartUploadCommand({ Bucket, Key, ContentType: contentType }));
  if (!UploadId) throw new Error("storage_returned_no_upload_id");
  const parts = await Promise.all(
    Array.from({ length: partCount }, async (_, i) => ({
      partNumber: i + 1,
      size: i === partCount - 1 ? size - partSize * (partCount - 1) : partSize,
      url: await getSignedUrl(s3, new UploadPartCommand({ Bucket, Key, UploadId, PartNumber: i + 1 }), {
        expiresIn: 3600,
      }),
    })),
  );
  return { uploadId: UploadId, partSize, partCount, parts };
}

export async function completeUpload(videoId: string, uploadId: string, parts: { partNumber: number; etag: string }[]) {
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  await s3.send(
    new CompleteMultipartUploadCommand({
      Bucket: config.s3.privateBucket,
      Key: sourceKey(videoId),
      UploadId: uploadId,
      MultipartUpload: { Parts: sorted.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })) },
    }),
  );
}

export async function downloadTo(bucket: string, key: string, path: string) {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  await pipeline(res.Body as Readable, createWriteStream(path));
}

export async function uploadFile(bucket: string, key: string, path: string, contentType: string, cacheControl?: string) {
  const { size } = await stat(path);
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: createReadStream(path),
      ContentLength: size,
      ContentType: contentType,
      CacheControl: cacheControl,
    }),
  );
}

export async function readText(bucket: string, key: string): Promise<string> {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!res.Body) throw new Error(`empty object ${key}`);
  return res.Body.transformToString();
}

export function getObject(bucket: string, key: string, range?: string) {
  return s3.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: range }));
}
