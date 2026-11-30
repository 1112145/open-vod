import { Readable } from "node:stream";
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
  type S3Client,
} from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import { parseEnv, type AppEnv } from "../env.js";
import { createStorageDriver } from "./factory.js";
import { S3StorageDriver } from "./s3.js";
import { streamToBuffer, streamToString } from "./utils.js";

function createBaseEnv(overrides: Partial<AppEnv> = {}): AppEnv {
  return {
    ...parseEnv({
      NODE_ENV: "test",
      PORT: "3000",
      DATABASE_URL: "postgres://openvod:openvod@localhost:5432/openvod",
      KEY_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      STORAGE_DRIVER: "s3",
      S3_ENDPOINT: "https://s3.example.com",
      S3_REGION: "us-east-1",
      S3_ACCESS_KEY_ID: "test-key",
      S3_SECRET_ACCESS_KEY: "test-secret",
      S3_BUCKET_PRIVATE: "open-vod-private",
      S3_BUCKET_MEDIA: "open-vod-media",
      S3_FORCE_PATH_STYLE: "false",
      CDN_DRIVER: "generic",
      CDN_BASE_URL: "https://cdn.example.com",
      AUTH_PROVIDERS: "local",
      AUTH_DISABLE_DEFAULT: "false",
    }),
    ...overrides,
  };
}

describe("S3StorageDriver", () => {
  it("resolves private and media buckets separately", () => {
    const driver = createStorageDriver(createBaseEnv());
    expect(driver.driver).toBe("s3");
    expect(driver.resolveBucket("private")).toBe("open-vod-private");
    expect(driver.resolveBucket("media")).toBe("open-vod-media");
    driver.destroy();
  });

  it("uses path-style addressing in presigned URLs when S3_FORCE_PATH_STYLE is true", async () => {
    const driver = createStorageDriver(
      createBaseEnv({
        S3_ENDPOINT: "https://storage.selfhosted.local:9000",
        S3_FORCE_PATH_STYLE: true,
      }),
    );

    try {
      const partUrl = new URL(
        await driver.presignPartUpload("private", "sources/vid-1/original", "upload-1", 3),
      );
      expect(partUrl.hostname).toBe("storage.selfhosted.local");
      expect(partUrl.pathname).toBe("/open-vod-private/sources/vid-1/original");
      expect(partUrl.searchParams.get("partNumber")).toBe("3");
      expect(partUrl.searchParams.get("uploadId")).toBe("upload-1");
      expect(partUrl.searchParams.get("X-Amz-Expires")).toBe("3600");
      expect(partUrl.searchParams.has("x-amz-checksum-crc32")).toBe(false);
      expect(partUrl.searchParams.has("x-amz-sdk-checksum-algorithm")).toBe(false);

      const getUrl = new URL(
        await driver.presignGetObject("private", "renditions/vid-1/720p.mp4", {
          expiresInSeconds: 600,
        }),
      );
      expect(getUrl.hostname).toBe("storage.selfhosted.local");
      expect(getUrl.pathname).toBe("/open-vod-private/renditions/vid-1/720p.mp4");
      expect(getUrl.searchParams.get("X-Amz-Expires")).toBe("600");
    } finally {
      driver.destroy();
    }
  });

  it("uses virtual-hosted-style addressing when S3_FORCE_PATH_STYLE is false", async () => {
    const driver = createStorageDriver(
      createBaseEnv({
        S3_ENDPOINT: "https://123456.r2.cloudflarestorage.com",
        S3_REGION: "auto",
        S3_FORCE_PATH_STYLE: false,
      }),
    );

    try {
      const partUrl = new URL(
        await driver.presignPartUpload("private", "sources/vid-1/original", "upload-1", 1),
      );
      expect(partUrl.hostname).toBe("open-vod-private.123456.r2.cloudflarestorage.com");
      expect(partUrl.pathname).toBe("/sources/vid-1/original");
      expect(partUrl.searchParams.has("x-amz-checksum-crc32")).toBe(false);
    } finally {
      driver.destroy();
    }
  });

  it("validates endpoint URL, keys, prefixes, part numbers, and expiry", async () => {
    expect(() =>
      createStorageDriver(createBaseEnv({ S3_ENDPOINT: "ftp://invalid.local" })),
    ).toThrow(/Unsupported S3_ENDPOINT/);

    const driver = createStorageDriver(createBaseEnv());
    try {
      await expect(driver.putObject("private", "", "data")).rejects.toThrow(/must not be empty/);
      await expect(driver.deletePrefix("media", "  ")).rejects.toThrow(/must not be empty/);
      await expect(driver.presignPartUpload("private", "k", "u", 0)).rejects.toThrow(RangeError);
      await expect(driver.presignPartUpload("private", "k", "u", 10_001)).rejects.toThrow(
        RangeError,
      );
      await expect(
        driver.presignGetObject("private", "k", { expiresInSeconds: 0 }),
      ).rejects.toThrow(RangeError);
      await expect(driver.completeMultipartUpload("private", "k", "u", [])).rejects.toThrow(
        /at least one part/,
      );
    } finally {
      driver.destroy();
    }
  });

  it("handles multipart upload lifecycle, part pagination, and sorted completion", async () => {
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof CreateMultipartUploadCommand) {
        return { UploadId: "u-123" };
      }
      if (command instanceof ListPartsCommand) {
        if (command.input.PartNumberMarker === undefined) {
          return {
            IsTruncated: true,
            NextPartNumberMarker: "1",
            Parts: [{ PartNumber: 2, ETag: '"etag-2"', Size: 1024 }],
          };
        }
        return {
          IsTruncated: false,
          Parts: [{ PartNumber: 1, ETag: '"etag-1"', Size: 5_242_880 }],
        };
      }
      if (command instanceof CompleteMultipartUploadCommand) {
        return { ETag: '"final-etag"', Location: "https://s3.example.com/k" };
      }
      if (command instanceof AbortMultipartUploadCommand) {
        return {};
      }
      throw new Error("Unexpected command");
    });

    const driver = new S3StorageDriver(
      {
        endpoint: "https://s3.example.com",
        region: "us-east-1",
        accessKeyId: "k",
        secretAccessKey: "s",
        privateBucket: "priv",
        mediaBucket: "med",
        forcePathStyle: true,
      },
      { send, destroy: vi.fn() } as unknown as S3Client,
    );

    const created = await driver.createMultipartUpload("private", "sources/v1/original", {
      contentType: "video/mp4",
    });
    expect(created).toEqual({
      uploadId: "u-123",
      bucket: "private",
      key: "sources/v1/original",
    });

    const parts = await driver.listParts("private", "sources/v1/original", "u-123");
    expect(parts).toEqual([
      { partNumber: 1, etag: '"etag-1"', size: 5_242_880 },
      { partNumber: 2, etag: '"etag-2"', size: 1024 },
    ]);

    const completed = await driver.completeMultipartUpload(
      "private",
      "sources/v1/original",
      "u-123",
      [
        { partNumber: 2, etag: '"etag-2"' },
        { partNumber: 1, etag: '"etag-1"' },
      ],
    );
    expect(completed).toEqual({
      etag: '"final-etag"',
      location: "https://s3.example.com/k",
    });

    const completeCmd = send.mock.calls.find(
      ([cmd]) => cmd instanceof CompleteMultipartUploadCommand,
    )?.[0] as CompleteMultipartUploadCommand;
    expect(completeCmd.input.MultipartUpload?.Parts).toEqual([
      { PartNumber: 1, ETag: '"etag-1"' },
      { PartNumber: 2, ETag: '"etag-2"' },
    ]);

    await driver.abortMultipartUpload("private", "sources/v1/original", "u-123");
    expect(send).toHaveBeenCalledWith(expect.any(AbortMultipartUploadCommand));
  });

  it("handles put, get, head (404 vs error), single delete, and paginated prefix deletion", async () => {
    const listCalls: Array<string | undefined> = [];
    const deletedBatches: string[][] = [];

    const send = vi.fn(async (command: unknown) => {
      if (command instanceof PutObjectCommand) {
        return { ETag: '"put-etag"' };
      }
      if (command instanceof GetObjectCommand) {
        return {
          Body: Readable.from(["hello ", "world"]),
          ContentLength: 11,
          ContentType: "text/plain",
          ETag: '"put-etag"',
        };
      }
      if (command instanceof HeadObjectCommand) {
        if (command.input.Key === "missing") {
          const err = new Error("Not Found") as Error & {
            $metadata?: { httpStatusCode?: number };
          };
          err.name = "NotFound";
          err.$metadata = { httpStatusCode: 404 };
          throw err;
        }
        if (command.input.Key === "forbidden") {
          const err = new Error("Forbidden") as Error & {
            $metadata?: { httpStatusCode?: number };
          };
          err.name = "AccessDenied";
          err.$metadata = { httpStatusCode: 403 };
          throw err;
        }
        return { ContentLength: 11, ContentType: "text/plain", ETag: '"put-etag"' };
      }
      if (command instanceof DeleteObjectCommand) {
        return {};
      }
      if (command instanceof ListObjectsV2Command) {
        listCalls.push(command.input.ContinuationToken);
        if (command.input.Prefix === "empty/") {
          return { IsTruncated: false, Contents: undefined };
        }
        if (command.input.ContinuationToken === undefined) {
          return {
            IsTruncated: true,
            NextContinuationToken: "page-2",
            Contents: [{ Key: "videos/v1/a.ts" }, { Key: "videos/v1/b.ts" }],
          };
        }
        return {
          IsTruncated: false,
          Contents: [{ Key: "videos/v1/c.ts" }],
        };
      }
      if (command instanceof DeleteObjectsCommand) {
        const keys = (command.input.Delete?.Objects ?? []).map((o) => o.Key ?? "");
        deletedBatches.push(keys);
        return { Errors: [] };
      }
      throw new Error("Unexpected command");
    });

    const driver = new S3StorageDriver(
      {
        endpoint: "https://s3.example.com",
        region: "us-east-1",
        accessKeyId: "k",
        secretAccessKey: "s",
        privateBucket: "priv",
        mediaBucket: "med",
        forcePathStyle: true,
      },
      { send, destroy: vi.fn() } as unknown as S3Client,
    );

    const putRes = await driver.putObject("media", "videos/v1/seg.ts", Buffer.from("hello world"), {
      contentType: "video/mp2t",
      cacheControl: "public, max-age=31536000, immutable",
    });
    expect(putRes).toEqual({ etag: '"put-etag"' });

    const got = await driver.getObject("media", "videos/v1/seg.ts");
    expect(await streamToString(got.body)).toBe("hello world");

    const buf = await streamToBuffer(Readable.from([Uint8Array.from([1, 2]), Buffer.from([3])]));
    expect(buf).toEqual(Buffer.from([1, 2, 3]));

    expect(await driver.headObject("media", "missing")).toBeNull();
    await expect(driver.headObject("media", "forbidden")).rejects.toThrow("Forbidden");
    expect(await driver.headObject("media", "present")).toEqual({
      contentLength: 11,
      contentType: "text/plain",
      etag: '"put-etag"',
    });

    await driver.deleteObject("media", "videos/v1/seg.ts");
    expect(send).toHaveBeenCalledWith(expect.any(DeleteObjectCommand));

    const emptyDel = await driver.deletePrefix("media", "empty/");
    expect(emptyDel).toEqual({ deletedCount: 0 });
    expect(deletedBatches).toEqual([]);

    const delRes = await driver.deletePrefix("media", "videos/v1/");
    expect(delRes).toEqual({ deletedCount: 3 });
    expect(listCalls).toEqual([undefined, undefined, "page-2"]);
    expect(deletedBatches).toEqual([
      ["videos/v1/a.ts", "videos/v1/b.ts"],
      ["videos/v1/c.ts"],
    ]);
  });

  it("throws when batch deletion reports object errors", async () => {
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof ListObjectsV2Command) {
        return { IsTruncated: false, Contents: [{ Key: "videos/v1/bad.ts" }] };
      }
      if (command instanceof DeleteObjectsCommand) {
        return {
          Errors: [{ Key: "videos/v1/bad.ts", Code: "AccessDenied", Message: "Denied" }],
        };
      }
      throw new Error("Unexpected command");
    });

    const driver = new S3StorageDriver(
      {
        endpoint: "https://s3.example.com",
        region: "us-east-1",
        accessKeyId: "k",
        secretAccessKey: "s",
        privateBucket: "priv",
        mediaBucket: "med",
        forcePathStyle: true,
      },
      { send, destroy: vi.fn() } as unknown as S3Client,
    );

    await expect(driver.deletePrefix("media", "videos/v1/")).rejects.toThrow(
      /videos\/v1\/bad\.ts.*AccessDenied/,
    );
  });

  it("passes Range, response overrides on presigned GET, and normalizes Web streams", async () => {
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof GetObjectCommand) {
        expect(command.input.Range).toBe("bytes=0-3");
        return {
          Body: new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("test"));
              controller.close();
            },
          }),
          ContentLength: 4,
        };
      }
      throw new Error("Unexpected command");
    });

    const driver = new S3StorageDriver(
      {
        endpoint: "https://s3.example.com",
        region: "us-east-1",
        accessKeyId: "k",
        secretAccessKey: "s",
        privateBucket: "priv",
        mediaBucket: "med",
        forcePathStyle: true,
      },
      { send, destroy: vi.fn() } as unknown as S3Client,
    );

    const got = await driver.getObject("private", "sources/v1/original", { range: "bytes=0-3" });
    expect(await streamToString(got.body)).toBe("test");

    const realDriver = createStorageDriver(createBaseEnv({ S3_FORCE_PATH_STYLE: true }));
    try {
      const presigned = new URL(
        await realDriver.presignGetObject("private", "sources/v1/original", {
          responseContentType: "video/mp4",
          responseContentDisposition: 'attachment; filename="video.mp4"',
        }),
      );
      expect(presigned.searchParams.get("response-content-type")).toBe("video/mp4");
      expect(presigned.searchParams.get("response-content-disposition")).toBe(
        'attachment; filename="video.mp4"',
      );
    } finally {
      realDriver.destroy();
    }

    expect(() =>
      createStorageDriver(
        createBaseEnv({ STORAGE_DRIVER: "gcs" as AppEnv["STORAGE_DRIVER"] }),
      ),
    ).toThrow(/Unsupported STORAGE_DRIVER/);
  });
});
