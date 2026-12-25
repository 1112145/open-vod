import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLOUDFLARE_R2_ONLY_ERROR,
  createCdnClient,
  createCdnClientFromEnv,
  deriveS3MediaBaseUrl,
  extractPlaylistSegmentUrls,
  getCloudflareCacheRule,
  isCloudflareR2Endpoint,
  KEY_URI_PLACEHOLDER,
  renderMediaPlaylist,
} from "./cdn.js";
import { createCdnPurge } from "./cdn-purge.js";
import { parseEnv } from "./env.js";

const SAMPLE_TEMPLATE = [
  "#EXTM3U",
  "#EXT-X-VERSION:3",
  "#EXT-X-TARGETDURATION:6",
  "#EXT-X-MEDIA-SEQUENCE:0",
  "#EXT-X-PLAYLIST-TYPE:VOD",
  `#EXT-X-KEY:METHOD=AES-128,URI="${KEY_URI_PLACEHOLDER}",IV=0x00112233445566778899aabbccddeeff`,
  "#EXTINF:6.000,",
  "seg_00000.ts",
  "#EXTINF:4.500,",
  "seg_00001.ts",
  "#EXT-X-ENDLIST",
  "",
].join("\n");

const baseEnv = {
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
};

describe("isCloudflareR2Endpoint", () => {
  it("accepts standard and jurisdictional Cloudflare R2 S3 endpoints", () => {
    expect(isCloudflareR2Endpoint("https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com")).toBe(true);
    expect(isCloudflareR2Endpoint("https://my-account.eu.r2.cloudflarestorage.com/")).toBe(true);
    expect(isCloudflareR2Endpoint("https://my-account.fedramp.r2.cloudflarestorage.com")).toBe(true);
  });

  it("rejects non-R2 providers, non-HTTPS URLs, and spoofed hostnames", () => {
    expect(isCloudflareR2Endpoint("http://localhost:3900")).toBe(false);
    expect(isCloudflareR2Endpoint("http://garage:3900")).toBe(false);
    expect(isCloudflareR2Endpoint("https://s3.us-east-1.amazonaws.com")).toBe(false);
    expect(isCloudflareR2Endpoint("https://s3.us-west-004.backblazeb2.com")).toBe(false);
    expect(isCloudflareR2Endpoint("http://acct.r2.cloudflarestorage.com")).toBe(false);
    expect(isCloudflareR2Endpoint("https://r2.cloudflarestorage.com")).toBe(false);
    expect(isCloudflareR2Endpoint("https://acct.r2.cloudflarestorage.com.evil.com")).toBe(false);
    expect(isCloudflareR2Endpoint("https://evil.com/acct.r2.cloudflarestorage.com")).toBe(false);
    expect(isCloudflareR2Endpoint("https://pub-123.r2.dev")).toBe(false);
  });
});

describe("CDN drivers", () => {
  it("resolves URLs for cloudflare driver with R2 origin", () => {
    const cdn = createCdnClient({
      driver: "cloudflare",
      baseUrl: "https://media.example.com/",
      s3Endpoint: "https://account123.r2.cloudflarestorage.com",
    });

    expect(cdn.driver).toBe("cloudflare");
    expect(cdn.baseUrl).toBe("https://media.example.com");
    expect(cdn.resolveUrl("videos/v1/720p/seg_00000.ts")).toBe(
      "https://media.example.com/videos/v1/720p/seg_00000.ts",
    );
    expect(cdn.resolveUrl("/videos/v1/poster.webp")).toBe(
      "https://media.example.com/videos/v1/poster.webp",
    );
  });

  it("rejects cloudflare driver when S3_ENDPOINT is not Cloudflare R2", () => {
    expect(() =>
      createCdnClient({
        driver: "cloudflare",
        baseUrl: "https://media.example.com",
        s3Endpoint: "https://s3.us-east-1.amazonaws.com",
      }),
    ).toThrow(CLOUDFLARE_R2_ONLY_ERROR);
  });

  it("resolves URLs for generic driver with any S3-compatible origin and optional path prefix", () => {
    const cdn = createCdnClient({
      driver: "generic",
      baseUrl: "https://cdn.example.net/vod/",
      s3Endpoint: "http://garage:3900",
    });

    expect(cdn.driver).toBe("generic");
    expect(cdn.baseUrl).toBe("https://cdn.example.net/vod");
    expect(cdn.resolveUrl("videos/v1/720p/seg_00000.ts")).toBe(
      "https://cdn.example.net/vod/videos/v1/720p/seg_00000.ts",
    );
  });

  it("supports none driver with explicit CDN_BASE_URL or derived S3 media URL fallback", () => {
    const withExplicitBase = createCdnClient({
      driver: "none",
      baseUrl: "http://localhost:3902",
      s3Endpoint: "http://localhost:3900",
      s3BucketMedia: "open-vod-media",
      s3ForcePathStyle: true,
    });
    expect(withExplicitBase.baseUrl).toBe("http://localhost:3902");
    expect(withExplicitBase.resolveUrl("videos/v1/seg_00000.ts")).toBe(
      "http://localhost:3902/videos/v1/seg_00000.ts",
    );

    const pathStyleFallback = createCdnClientFromEnv(
      parseEnv({
        ...baseEnv,
        CDN_DRIVER: "none",
      }),
    );
    expect(pathStyleFallback.driver).toBe("none");
    expect(pathStyleFallback.baseUrl).toBe("http://localhost:3900/open-vod-media");
    expect(pathStyleFallback.resolveUrl("videos/v1/seg_00000.ts")).toBe(
      "http://localhost:3900/open-vod-media/videos/v1/seg_00000.ts",
    );

    expect(
      deriveS3MediaBaseUrl({
        endpoint: "https://s3.us-east-1.amazonaws.com",
        bucket: "open-vod-media",
        forcePathStyle: false,
      }),
    ).toBe("https://open-vod-media.s3.us-east-1.amazonaws.com");
  });

  it("rejects path traversal or query/fragment injection in object keys", () => {
    const cdn = createCdnClient({
      driver: "generic",
      baseUrl: "https://cdn.example.net",
    });

    expect(() => cdn.resolveUrl("../secret/key.bin")).toThrow(/invalid path segment/);
    expect(() => cdn.resolveUrl("videos/v1/seg.ts?token=abc")).toThrow(/query, fragment/);
  });
});

describe("renderMediaPlaylist", () => {
  it("renders a template across CDN switches without modifying the template", () => {
    const cloudflareCdn = createCdnClientFromEnv(
      parseEnv({
        ...baseEnv,
        S3_ENDPOINT: "https://acct123.r2.cloudflarestorage.com",
        CDN_DRIVER: "cloudflare",
        CDN_BASE_URL: "https://media.example.com",
      }),
    );

    const genericCdn = createCdnClientFromEnv(
      parseEnv({
        ...baseEnv,
        CDN_DRIVER: "generic",
        CDN_BASE_URL: "https://cdn.example.net",
      }),
    );

    const keyUri = "https://api.example.com/keys/vid_1/0?token=session_1";
    const cfPlaylist = renderMediaPlaylist({
      template: SAMPLE_TEMPLATE,
      mediaPrefix: "videos/vid_1/v1/720p",
      cdn: cloudflareCdn,
      resolveKeyUri: () => keyUri,
    });

    const genericPlaylist = renderMediaPlaylist({
      template: SAMPLE_TEMPLATE,
      mediaPrefix: "videos/vid_1/v1/720p",
      cdn: genericCdn,
      resolveKeyUri: () => keyUri,
    });

    expect(cfPlaylist).toContain(`URI="${keyUri}"`);
    expect(cfPlaylist).not.toContain(KEY_URI_PLACEHOLDER);
    expect(extractPlaylistSegmentUrls(cfPlaylist)).toEqual([
      "https://media.example.com/videos/vid_1/v1/720p/seg_00000.ts",
      "https://media.example.com/videos/vid_1/v1/720p/seg_00001.ts",
    ]);

    expect(extractPlaylistSegmentUrls(genericPlaylist)).toEqual([
      "https://cdn.example.net/videos/vid_1/v1/720p/seg_00000.ts",
      "https://cdn.example.net/videos/vid_1/v1/720p/seg_00001.ts",
    ]);
  });

  it("supports {{KEY_URI:id}} key placeholders and rejects hardcoded segment URLs in templates", () => {
    const cdn = createCdnClient({
      driver: "generic",
      baseUrl: "https://cdn.example.net",
    });

    const rendered = renderMediaPlaylist({
      template: '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="{{KEY_URI:2}}",IV=0x01\nseg_00002.ts\n',
      mediaPrefix: "/videos/vid_1/v1/720p/",
      cdn,
      resolveKeyUri: (keyId) => `https://api.example.com/keys/vid_1/${keyId}?token=s1`,
    });

    expect(rendered).toContain('URI="https://api.example.com/keys/vid_1/2?token=s1"');
    expect(extractPlaylistSegmentUrls(rendered)).toEqual([
      "https://cdn.example.net/videos/vid_1/v1/720p/seg_00002.ts",
    ]);

    expect(() =>
      renderMediaPlaylist({
        template: "#EXTM3U\nhttps://old-cdn.example.com/seg_00000.ts\n",
        mediaPrefix: "videos/vid_1/v1/720p",
        cdn,
        resolveKeyUri: () => "https://api.example.com/keys/vid_1/0?token=s1",
      }),
    ).toThrow(/relative segment paths/);
  });

  it("generates Cloudflare Cache Rule specification for the media host", () => {
    const rule = getCloudflareCacheRule("https://media.example.com/");
    expect(rule).toEqual({
      ruleName: "Cache open-vod media segments",
      host: "media.example.com",
      expression: '(http.host eq "media.example.com")',
      cacheEligibility: "eligible_for_cache",
      edgeTtlMode: "respect_origin",
      browserTtlMode: "respect_origin",
      expectedSegmentCacheControl: "public, max-age=31536000, immutable",
    });
  });
});

describe("purging the CDN", () => {
  const folders = ["https://media.example.com/videos/v1/", "https://media.example.com/images/v1/"];
  const keys = { S3_ACCESS_KEY_ID: "key", S3_SECRET_ACCESS_KEY: "secret" };

  afterEach(() => vi.unstubAllGlobals());

  it("asks Cloudflare for both folders in one request", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    const purge = createCdnPurge({
      ...keys,
      CDN_DRIVER: "cloudflare",
      CDN_ZONE_ID: "zone1",
      CDN_API_TOKEN: "token1",
      CDN_API_URL: undefined,
    });
    await purge!(folders);

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.cloudflare.com/client/v4/zones/zone1/purge_cache");
    expect(init.headers).toMatchObject({ Authorization: "Bearer token1" });
    expect(JSON.parse(String(init.body))).toEqual({
      prefixes: ["media.example.com/videos/v1/", "media.example.com/images/v1/"],
    });
  });

  it("reports a refusal, and does nothing without access", async () => {
    vi.stubGlobal("fetch", async () => new Response("no access", { status: 403 }));
    const env = { ...keys, CDN_ZONE_ID: undefined, CDN_API_URL: undefined };
    const purge = createCdnPurge({ ...env, CDN_DRIVER: "bunny", CDN_API_TOKEN: "key" });
    await expect(purge!(folders)).rejects.toThrow("Bunny answered 403: no access");
    expect(createCdnPurge({ ...env, CDN_DRIVER: "bunny", CDN_API_TOKEN: undefined })).toBeNull();
    expect(createCdnPurge({ ...env, CDN_DRIVER: "generic", CDN_API_TOKEN: "key" })).toBeNull();
  });
});

describe("the script that checks signatures at Cloudflare", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const cdn = createCdnClient({
    driver: "generic",
    baseUrl: "https://media.example.com",
    signing: { signing: "hmac", key: secret },
  });
  const inAnHour = new Date(Date.now() + 3_600_000);
  const origin = vi.fn(async (_request: Request) => new Response("segment"));

  const status = async (key: string, query: string | null, SIGNING_KEY = secret) => {
    const script = new URL("../../../deploy/cloudflare/verify-segments.js", import.meta.url);
    const { default: worker } = await import(script.href);
    const request = new Request(`${cdn.resolveUrl(key)}?${query ?? ""}`);
    return ((await worker.fetch(request, { SIGNING_KEY })) as Response).status;
  };

  beforeEach(() => {
    origin.mockClear();
    vi.stubGlobal("fetch", origin);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("serves everything in the signed folder, from an address without the signature", async () => {
    const query = cdn.signPrefix("videos/a/v1/", inAnHour);
    expect(await status("videos/a/v1/720p/seg_00000.ts", query)).toBe(200);
    expect(origin.mock.calls[0]![0].url).toBe("https://media.example.com/videos/a/v1/720p/seg_00000.ts");
  });

  it("refuses other folders, old, changed and missing signatures", async () => {
    const segment = "videos/a/v1/720p/seg_00000.ts";
    const query = cdn.signPrefix("videos/a/v1/", inAnHour)!;
    const later = new URLSearchParams(query);
    later.set("expires", String(Number(later.get("expires")) + 60));
    const wider = new URLSearchParams(query);
    wider.set("path", "/videos/");

    expect(await status("videos/b/v1/720p/seg_00000.ts", query)).toBe(403);
    expect(await status(segment, cdn.signPrefix("videos/a/v1/", new Date(Date.now() - 1000)))).toBe(403);
    expect(await status(segment, later.toString())).toBe(403);
    expect(await status(segment, wider.toString())).toBe(403);
    expect(await status(segment, query, "another secret")).toBe(403);
    expect(await status(segment, `${query}%%%`)).toBe(403);
    expect(await status(segment, null)).toBe(403);
    expect(origin).not.toHaveBeenCalled();
  });
});

describe("CDN settings", () => {
  const read = (env: Record<string, string>) => () =>
    parseEnv({ ...baseEnv, CDN_BASE_URL: "https://media.example.com", ...env });

  it("says which settings do not fit together", () => {
    expect(read({ CDN_DRIVER: "bunny", CDN_SIGNING: "cloudfront" })).toThrow(
      "CDN_SIGNING: must be none or bunny with CDN_DRIVER=bunny",
    );
    expect(read({ CDN_SIGNING: "hmac" })).toThrow("CDN_SIGNING_KEY: is required");
    expect(read({ CDN_SIGNING: "hmac", CDN_SIGNING_KEY: "short" })).toThrow("too short");
    expect(
      read({ CDN_DRIVER: "cloudfront", CDN_SIGNING: "cloudfront", CDN_SIGNING_KEY: "x" }),
    ).toThrow(/CDN_SIGNING_KEY_ID: is required.*private key in PEM format/);
  });

  it("reads a CloudFront key from one line", () => {
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const forms = [privateKey, privateKey.replaceAll("\n", "\\n"), Buffer.from(privateKey).toString("base64")];
    for (const CDN_SIGNING_KEY of forms) {
      const env = { CDN_DRIVER: "cloudfront", CDN_SIGNING: "cloudfront", CDN_SIGNING_KEY_ID: "K1" };
      expect(read({ ...env, CDN_SIGNING_KEY })).not.toThrow();
    }
  });
});
