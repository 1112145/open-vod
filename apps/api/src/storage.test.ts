import { createStorageDriver, parseEnv } from "@open-vod/core";
import { describe, expect, it } from "vitest";

const baseEnv: Record<string, string> = {
  NODE_ENV: "test",
  PORT: "3000",
  DATABASE_URL: "postgres://openvod:openvod@localhost:5432/openvod",
  KEY_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  STORAGE_DRIVER: "s3",
  S3_ENDPOINT: "http://garage:3900",
  S3_REGION: "garage",
  S3_ACCESS_KEY_ID: "GK000000000000000000000001",
  S3_SECRET_ACCESS_KEY: "0000000000000000000000000000000000000000000000000000000000000000",
  S3_BUCKET_PRIVATE: "open-vod-private",
  S3_BUCKET_MEDIA: "open-vod-media",
  S3_FORCE_PATH_STYLE: "true",
  CDN_DRIVER: "generic",
  CDN_BASE_URL: "http://localhost:3902",
};

describe("API storage configuration", () => {
  it("fails startup configuration when S3_BUCKET_MEDIA is missing", () => {
    const { S3_BUCKET_MEDIA: _, ...envWithoutMediaBucket } = baseEnv;
    expect(() => parseEnv(envWithoutMediaBucket)).toThrow(/S3_BUCKET_MEDIA/);
  });

  it("presigns part URLs using path-style addressing when S3_FORCE_PATH_STYLE is true", async () => {
    const env = parseEnv({ ...baseEnv, S3_FORCE_PATH_STYLE: "true" });
    const storage = createStorageDriver(env);
    try {
      const presigned = await storage.presignPartUpload(
        "private",
        "sources/video-1/original",
        "upload-1",
        1,
      );
      const url = new URL(presigned);
      expect(url.hostname).toBe("garage");
      expect(url.hostname).not.toContain(env.S3_BUCKET_PRIVATE);
      expect(url.pathname).toBe(`/${env.S3_BUCKET_PRIVATE}/sources/video-1/original`);
    } finally {
      storage.destroy();
    }
  });
});
