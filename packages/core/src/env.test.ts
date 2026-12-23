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
    expect(env.WORKER_CONCURRENCY).toBe(1);
    expect(env.WORKER_POLL_INTERVAL_SECONDS).toBe(2);
    expect(env.MAX_VIDEO_DURATION_SECONDS).toBe(14_400);
  });

  it("refuses the example secrets anywhere but on localhost", () => {
    const publicUrls = { PUBLIC_DASHBOARD_URL: "https://vod.example.com" };
    expect(() => parseEnv({ ...validEnv, ...publicUrls })).toThrow(/KEY_ENCRYPTION_KEY.*openssl/);
    expect(() =>
      parseEnv({ ...validEnv, ...publicUrls, KEY_ENCRYPTION_KEY: "ab".repeat(32) }),
    ).not.toThrow();
    expect(() =>
      parseEnv({
        ...validEnv,
        ...publicUrls,
        KEY_ENCRYPTION_KEY: "ab".repeat(32),
        S3_SECRET_ACCESS_KEY: "0".repeat(64),
      }),
    ).toThrow(/S3_SECRET_ACCESS_KEY/);
  });

  it("throws naming the missing environment variable", () => {
    const { S3_BUCKET_MEDIA: _, ...incomplete } = validEnv;
    expect(() => parseEnv(incomplete)).toThrow(/S3_BUCKET_MEDIA/);
  });

  it("allows CDN_DRIVER=none without CDN_BASE_URL", () => {
    const { CDN_BASE_URL: _, ...withoutCdnBase } = validEnv;
    const env = parseEnv({ ...withoutCdnBase, CDN_DRIVER: "none" });
    expect(env.CDN_DRIVER).toBe("none");
    expect(env.CDN_BASE_URL).toBeUndefined();
  });

  it("requires CDN_BASE_URL for generic and cloudflare drivers", () => {
    const { CDN_BASE_URL: _, ...withoutCdnBase } = validEnv;
    expect(() => parseEnv({ ...withoutCdnBase, CDN_DRIVER: "generic" })).toThrow(/CDN_BASE_URL/);
    expect(() =>
      parseEnv({
        ...withoutCdnBase,
        CDN_DRIVER: "cloudflare",
        S3_ENDPOINT: "https://acct123.r2.cloudflarestorage.com",
      }),
    ).toThrow(/CDN_BASE_URL/);
  });

  it("rejects cloudflare CDN_DRIVER when S3_ENDPOINT is not Cloudflare R2", () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        CDN_DRIVER: "cloudflare",
        CDN_BASE_URL: "https://media.example.com",
        S3_ENDPOINT: "http://garage:3900",
      }),
    ).toThrow(/Cloudflare's CDN terms only allow video stored on Cloudflare/);
  });

  it("accepts cloudflare CDN_DRIVER with a Cloudflare R2 S3_ENDPOINT", () => {
    const env = parseEnv({
      ...validEnv,
      CDN_DRIVER: "cloudflare",
      CDN_BASE_URL: "https://media.example.com",
      S3_ENDPOINT: "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",
    });
    expect(env.CDN_DRIVER).toBe("cloudflare");
    expect(env.CDN_BASE_URL).toBe("https://media.example.com");
  });

  it("throws when KEY_ENCRYPTION_KEY is not a 32-byte hex or base64 key", () => {
    expect(() => parseEnv({ ...validEnv, KEY_ENCRYPTION_KEY: "not-a-valid-key" })).toThrow(
      /KEY_ENCRYPTION_KEY/,
    );
  });
});
