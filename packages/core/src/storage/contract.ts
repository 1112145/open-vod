import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { ObjectStorage } from "./types.js";
import { streamToBuffer, streamToString } from "./utils.js";

const DEFAULT_PART_SIZE_BYTES = 5 * 1024 * 1024;

export interface StorageContractOptions {
  /** Base prefix used for test objects (defaults to a unique contract-test/<uuid> prefix). */
  prefix?: string;
  /** Size of non-final multipart part in bytes (defaults to 5 MiB, valid on R2, S3, Garage, SeaweedFS). */
  partSizeBytes?: number;
  /** When set, asserts path-style vs virtual-hosted-style addressing on presigned URLs. */
  expectForcePathStyle?: boolean;
}

export interface StorageContractResult {
  prefix: string;
  multipartUpload: true;
  presignedPartUrls: true;
  listingParts: true;
  abortMultipartUpload: true;
  put: true;
  get: true;
  rangeGet: true;
  presignedGet: true;
  prefixDeletion: true;
}

export interface PrivateBucketCheckResult {
  url: string;
  status: number;
  denied: boolean;
}

function assertAddressingStyle(
  presignedUrl: string,
  bucketName: string,
  expectForcePathStyle?: boolean,
): void {
  const parsed = new URL(presignedUrl);
  assert.equal(
    parsed.searchParams.has("x-amz-checksum-crc32"),
    false,
    "Presigned URL must not force x-amz-checksum-crc32",
  );
  assert.equal(
    parsed.searchParams.has("x-amz-sdk-checksum-algorithm"),
    false,
    "Presigned URL must not force x-amz-sdk-checksum-algorithm",
  );

  if (expectForcePathStyle === true) {
    assert.ok(
      parsed.pathname.startsWith(`/${bucketName}/`),
      `Expected path-style URL with "/${bucketName}/" in path, got ${presignedUrl}`,
    );
    assert.ok(
      !parsed.hostname.includes(bucketName),
      `Expected bucket "${bucketName}" not to be in hostname for path-style URL, got ${parsed.hostname}`,
    );
  } else if (expectForcePathStyle === false) {
    assert.ok(
      parsed.hostname.startsWith(`${bucketName}.`),
      `Expected virtual-hosted-style URL with "${bucketName}." in hostname, got ${parsed.hostname}`,
    );
  }
}

async function uploadPresignedPart(url: string, payload: Buffer): Promise<string> {
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Length": String(payload.byteLength) },
    body: new Uint8Array(payload),
  });
  assert.equal(
    res.status,
    200,
    `Expected presigned part PUT to return 200, got ${res.status} (${await res.text()})`,
  );
  const etag = res.headers.get("etag");
  assert.ok(etag && etag.length > 0, "Expected storage to return an ETag header on part PUT");
  return etag;
}

/**
 * Runs the full S3 storage contract test suite against a live StorageDriver:
 * multipart upload, presigned part URLs, listing parts, abort, put, get, range get,
 * presigned get, and prefix deletion across both private and media buckets.
 */
export async function runStorageContractTests(
  driver: ObjectStorage,
  options: StorageContractOptions = {},
): Promise<StorageContractResult> {
  const prefix = options.prefix ?? `contract-test/${randomUUID()}`;
  const partSizeBytes = options.partSizeBytes ?? DEFAULT_PART_SIZE_BYTES;
  const privateBucketName = driver.resolveBucket("private");

  try {
    // 1. Multipart upload + presigned part URLs + listing parts + complete + get + integrity check
    const multipartKey = `${prefix}/sources/sample.bin`;
    const part1 = Buffer.alloc(partSizeBytes, 0x61);
    const part2 = Buffer.alloc(64 * 1024, 0x62);
    const combinedExpectedHash = createHash("sha256")
      .update(part1)
      .update(part2)
      .digest("hex");

    const upload = await driver.createMultipartUpload("private", multipartKey, {
      contentType: "application/octet-stream",
    });
    assert.ok(upload.uploadId.length > 0, "createMultipartUpload must return uploadId");

    const part1Url = await driver.presignPartUpload("private", multipartKey, upload.uploadId, 1, {
      expiresInSeconds: 3600,
    });
    const part2Url = await driver.presignPartUpload("private", multipartKey, upload.uploadId, 2, {
      expiresInSeconds: 3600,
    });
    assertAddressingStyle(part1Url, privateBucketName, options.expectForcePathStyle);
    assertAddressingStyle(part2Url, privateBucketName, options.expectForcePathStyle);

    const etag1 = await uploadPresignedPart(part1Url, part1);
    const etag2 = await uploadPresignedPart(part2Url, part2);

    const listedParts = await driver.listParts("private", multipartKey, upload.uploadId);
    assert.equal(listedParts.length, 2, `Expected 2 listed parts, got ${listedParts.length}`);
    assert.equal(listedParts[0]?.partNumber, 1);
    assert.equal(listedParts[0]?.size, part1.byteLength);
    assert.equal(listedParts[1]?.partNumber, 2);
    assert.equal(listedParts[1]?.size, part2.byteLength);

    await driver.completeMultipartUpload("private", multipartKey, upload.uploadId, [
      { partNumber: 2, etag: etag2 },
      { partNumber: 1, etag: etag1 },
    ]);

    const headMultipart = await driver.headObject("private", multipartKey);
    assert.ok(headMultipart !== null, "Completed multipart object must exist");
    assert.equal(headMultipart.contentLength, part1.byteLength + part2.byteLength);

    const fetchedMultipart = await driver.getObject("private", multipartKey);
    const fetchedMultipartBuf = await streamToBuffer(fetchedMultipart.body);
    assert.equal(fetchedMultipartBuf.byteLength, part1.byteLength + part2.byteLength);
    assert.equal(
      createHash("sha256").update(fetchedMultipartBuf).digest("hex"),
      combinedExpectedHash,
      "Completed multipart object bytes must match uploaded parts",
    );

    // 2. Abort multipart upload
    const abortedKey = `${prefix}/sources/aborted.bin`;
    const abortedUpload = await driver.createMultipartUpload("private", abortedKey);
    const abortedPartUrl = await driver.presignPartUpload(
      "private",
      abortedKey,
      abortedUpload.uploadId,
      1,
    );
    await uploadPresignedPart(abortedPartUrl, Buffer.from("abort-me"));
    const beforeAbort = await driver.listParts("private", abortedKey, abortedUpload.uploadId);
    assert.equal(beforeAbort.length, 1);
    await driver.abortMultipartUpload("private", abortedKey, abortedUpload.uploadId);
    await assert.rejects(
      () => driver.listParts("private", abortedKey, abortedUpload.uploadId),
      "Listing parts on an aborted upload must fail",
    );
    assert.equal(await driver.headObject("private", abortedKey), null);

    // 3. Put + Get + Range Get across both private (renditions) and media (segments) buckets
    const renditionKey = `${prefix}/renditions/720p.mp4`;
    const renditionPayload = Buffer.from("clean-rendition-bytes-0123456789");
    await driver.putObject("private", renditionKey, renditionPayload, {
      contentType: "video/mp4",
    });
    const gotRendition = await driver.getObject("private", renditionKey);
    const gotRenditionBuf = await streamToBuffer(gotRendition.body);
    assert.deepEqual(gotRenditionBuf, renditionPayload);

    const segmentKey = `${prefix}/videos/v1/720p/seg-0001.ts`;
    const segmentPayload = Buffer.from("encrypted-mpegts-segment-payload");
    await driver.putObject("media", segmentKey, segmentPayload, {
      contentType: "video/mp2t",
      cacheControl: "public, max-age=31536000, immutable",
    });
    const gotSegment = await driver.getObject("media", segmentKey);
    assert.deepEqual(await streamToBuffer(gotSegment.body), segmentPayload);

    const gotRange = await driver.getObject("media", segmentKey, { range: "bytes=0-8" });
    assert.equal(await streamToString(gotRange.body), "encrypted");

    // 4. Presigned GET URL
    const presignedGetUrl = await driver.presignGetObject("private", renditionKey, {
      expiresInSeconds: 300,
    });
    const presignedGetRes = await fetch(presignedGetUrl);
    assert.equal(
      presignedGetRes.status,
      200,
      `Expected presigned GET to return 200, got ${presignedGetRes.status}`,
    );
    const presignedGetBuf = Buffer.from(await presignedGetRes.arrayBuffer());
    assert.deepEqual(presignedGetBuf, renditionPayload);

    // 5. Prefix deletion (only deletes matching prefix, keeps sibling, handles empty prefix)
    await driver.putObject("media", `${prefix}/cleanup/a.txt`, "a");
    await driver.putObject("media", `${prefix}/cleanup/nested/b.txt`, "b");
    await driver.putObject("media", `${prefix}/cleanup/nested/c.txt`, "c");
    await driver.putObject("media", `${prefix}/keep.txt`, "keep");

    const deleted = await driver.deletePrefix("media", `${prefix}/cleanup/`);
    assert.equal(deleted.deletedCount, 3);
    assert.equal(await driver.headObject("media", `${prefix}/cleanup/a.txt`), null);
    assert.equal(await driver.headObject("media", `${prefix}/cleanup/nested/b.txt`), null);
    assert.equal(await driver.headObject("media", `${prefix}/cleanup/nested/c.txt`), null);
    assert.notEqual(await driver.headObject("media", `${prefix}/keep.txt`), null);

    const emptyDelete = await driver.deletePrefix("media", `${prefix}/cleanup/`);
    assert.equal(emptyDelete.deletedCount, 0);

    return {
      prefix,
      multipartUpload: true,
      presignedPartUrls: true,
      listingParts: true,
      abortMultipartUpload: true,
      put: true,
      get: true,
      rangeGet: true,
      presignedGet: true,
      prefixDeletion: true,
    };
  } finally {
    await driver.deletePrefix("private", `${prefix}/`).catch(() => {});
    await driver.deletePrefix("media", `${prefix}/`).catch(() => {});
  }
}

/**
 * Verifies that an unauthenticated HTTP GET against a source object in the private bucket is denied.
 */
export async function checkPrivateBucketNotPublic(
  driver: ObjectStorage,
  endpoint: string,
  forcePathStyle = true,
): Promise<PrivateBucketCheckResult> {
  const key = `private-check/${randomUUID()}/source.bin`;
  const bucketName = driver.resolveBucket("private");
  await driver.putObject("private", key, "confidential-source", {
    contentType: "application/octet-stream",
  });

  try {
    const base = new URL(endpoint);
    const url = forcePathStyle
      ? `${base.origin}/${bucketName}/${key}`
      : `${base.protocol}//${bucketName}.${base.host}/${key}`;

    const res = await fetch(url);
    const denied = res.status === 401 || res.status === 403 || res.status === 400;
    return { url, status: res.status, denied };
  } finally {
    await driver.deleteObject("private", key).catch(() => {});
  }
}
