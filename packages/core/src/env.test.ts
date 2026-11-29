import { describe, expect, it } from "vitest";
import { parseEnv } from "./env.js";

const validEnv = {
  DATABASE_URL: "postgres://openvod:openvod@localhost:5432/openvod",
  KEY_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  STORAGE_DRIVER: "s3",
  S3_ENDPOINT: "http://localhost:3900",
  S3_REGION: "garage",
  S3_ACCESS_KEY_ID: "dev-key",
  S3_SECRET_ACCESS_KEY: "dev-secret",
  S3_BUCKET_PRIVATE: "open-vod-private",
  S3_BUCKET_MEDIA: "open-vod-media",
  S3_FORCE_PATH_STYLE: "true",
  CDN_DRIVER: "generic",
  CDN_BASE_URL: "http://localhost:3902",
};

describe("parseEnv", () => {
  it("parses valid environment configuration with defaults", () => {
    const env = parseEnv(validEnv);
    expect(env.PORT).toBe(3000);
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.AUTH_DISABLE_DEFAULT).toBe(false);
    expect(env.CDN_DRIVER).toBe("generic");
  });

  it("throws naming the missing environment variable", () => {
    const { S3_BUCKET_MEDIA: _, ...incomplete } = validEnv;
    expect(() => parseEnv(incomplete)).toThrow(/S3_BUCKET_MEDIA/);
  });
});
