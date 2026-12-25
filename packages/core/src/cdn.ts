import { type CdnSigningOptions, createFolderSigner } from "./cdn-signing.js";
import type { AppEnv } from "./env.js";
import type { CdnDriver } from "./schemas.js";

export const CLOUDFLARE_R2_ONLY_ERROR =
  "Cloudflare's CDN terms only allow video stored on Cloudflare (S3_ENDPOINT must point to Cloudflare R2, e.g. https://<account-id>.r2.cloudflarestorage.com)";

/** Written by packaging into every media playlist template; replaced per session by the key URI. */
export const KEY_URI_PLACEHOLDER = "__OVOD_KEY_URI__";

const KEY_TEMPLATE_PLACEHOLDER_RE = /\{\{KEY_URI(?::([^}]+))?\}\}/;
const R2_ENDPOINT_SUFFIX = ".r2.cloudflarestorage.com";
const DNS_LABEL_RE = /^[a-z0-9-]+$/i;
const ABSOLUTE_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

export interface CdnClient {
  readonly driver: CdnDriver;
  readonly baseUrl: string;
  /** Resolves a media object key (segment, poster, sprite) to a delivery URL. */
  resolveUrl(objectKey: string): string;
  /**
   * The query that opens every file below a prefix until the given time, or null when the CDN
   * serves segments to anybody. One signature for a whole version lets the player replace it.
   */
  signPrefix(objectPrefix: string, expiresAt: Date): string | null;
}

export interface CdnClientOptions {
  driver: CdnDriver;
  baseUrl?: string | undefined;
  s3Endpoint?: string | undefined;
  s3BucketMedia?: string | undefined;
  s3ForcePathStyle?: boolean | undefined;
  signing?: CdnSigningOptions | undefined;
}

export interface CloudflareCacheRuleSpec {
  ruleName: string;
  host: string;
  expression: string;
  cacheEligibility: "eligible_for_cache";
  edgeTtlMode: "respect_origin";
  browserTtlMode: "respect_origin";
  expectedSegmentCacheControl: string;
}

export interface RenderMediaPlaylistOptions {
  template: string;
  mediaPrefix?: string | undefined;
  cdn: CdnClient;
  resolveKeyUri: (keyId: string) => string;
  /** From `signPrefix`: added to every segment URL. */
  segmentQuery?: string | null | undefined;
}

/** Checks whether a string is a clean HTTP(S) base URL without query params or hash fragments. */
export function isValidHttpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.search &&
    !url.hash
  );
}

/** Normalizes a CDN or origin base URL without a trailing slash. */
export function normalizeBaseUrl(raw: string): string {
  if (!isValidHttpUrl(raw)) {
    throw new Error(`Invalid HTTP(S) base URL: "${raw}"`);
  }
  return new URL(raw).toString().replace(/\/+$/, "");
}

/**
 * Checks whether S3_ENDPOINT points to Cloudflare R2
 * (`https://<account>[.<jurisdiction>].r2.cloudflarestorage.com`).
 */
export function isCloudflareR2Endpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }

  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.pathname !== "/"
  ) {
    return false;
  }

  const hostname = url.hostname.toLowerCase();
  if (!hostname.endsWith(R2_ENDPOINT_SUFFIX)) {
    return false;
  }

  const prefix = hostname.slice(0, -R2_ENDPOINT_SUFFIX.length);
  if (!prefix) {
    return false;
  }

  const labels = prefix.split(".");
  return labels.length >= 1 && labels.length <= 2 && labels.every((label) => DNS_LABEL_RE.test(label));
}

/** Derives a direct public S3 media bucket base URL when CDN_DRIVER is "none" and CDN_BASE_URL is omitted. */
export function deriveS3MediaBaseUrl(params: {
  endpoint: string;
  bucket: string;
  forcePathStyle: boolean;
}): string {
  const bucket = params.bucket.trim();
  if (!bucket || /[/?#\s]/.test(bucket)) {
    throw new Error(`Invalid S3 media bucket name: "${params.bucket}"`);
  }
  if (!isValidHttpUrl(params.endpoint)) {
    throw new Error(`Invalid S3_ENDPOINT URL: "${params.endpoint}"`);
  }

  const url = new URL(params.endpoint);
  const basePath = url.pathname.replace(/\/+$/, "");

  if (params.forcePathStyle) {
    return `${url.origin}${basePath}/${encodeURIComponent(bucket)}`;
  }

  return `${url.protocol}//${bucket}.${url.host}${basePath}`;
}

function normalizeObjectPath(rawPath: string, allowEmpty = false): string {
  const trimmed = rawPath.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    if (allowEmpty) return "";
    throw new Error("Media object key must not be empty");
  }
  if (/[?#\\]/.test(rawPath)) {
    throw new Error(`Invalid media object key "${rawPath}": query, fragment, or backslash not allowed`);
  }

  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") {
      throw new Error(`Invalid media object key "${rawPath}": invalid path segment`);
    }
  }

  return segments.map((segment) => encodeURIComponent(segment)).join("/");
}

function resolveConfiguredBaseUrl(options: CdnClientOptions): string {
  const trimmedBase = options.baseUrl?.trim();

  if (options.driver === "cloudflare") {
    if (!options.s3Endpoint || !isCloudflareR2Endpoint(options.s3Endpoint)) {
      throw new Error(CLOUDFLARE_R2_ONLY_ERROR);
    }
    if (!trimmedBase) {
      throw new Error("CDN_BASE_URL is required when CDN_DRIVER is \"cloudflare\"");
    }
    return normalizeBaseUrl(trimmedBase);
  }

  if (options.driver !== "none") {
    if (!trimmedBase) {
      throw new Error(`CDN_BASE_URL is required when CDN_DRIVER is "${options.driver}"`);
    }
    return normalizeBaseUrl(trimmedBase);
  }

  if (trimmedBase) {
    return normalizeBaseUrl(trimmedBase);
  }

  if (!options.s3Endpoint || !options.s3BucketMedia) {
    throw new Error(
      "Either CDN_BASE_URL or S3_ENDPOINT + S3_BUCKET_MEDIA is required when CDN_DRIVER is \"none\"",
    );
  }

  return deriveS3MediaBaseUrl({
    endpoint: options.s3Endpoint,
    bucket: options.s3BucketMedia,
    forcePathStyle: options.s3ForcePathStyle ?? false,
  });
}

/** Creates a CDN driver client for delivering encrypted HLS segments and media assets. */
export function createCdnClient(options: CdnClientOptions): CdnClient {
  const baseUrl = resolveConfiguredBaseUrl(options);

  const resolveUrl = (objectKey: string): string => `${baseUrl}/${normalizeObjectPath(objectKey)}`;
  const signFolder = options.signing ? createFolderSigner(options.signing) : null;

  return {
    driver: options.driver,
    baseUrl,
    resolveUrl,
    signPrefix: (prefix, expiresAt) => signFolder?.(`${resolveUrl(prefix)}/`, expiresAt) ?? null,
  };
}

/** Creates the configured CDN driver client from parsed runtime environment variables. */
export function createCdnClientFromEnv(env: AppEnv): CdnClient {
  return createCdnClient({
    driver: env.CDN_DRIVER,
    baseUrl: env.CDN_BASE_URL,
    // Without a CDN, viewers fetch segments from storage, so they need the address they can reach.
    s3Endpoint:
      env.CDN_DRIVER === "none" ? (env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT) : env.S3_ENDPOINT,
    s3BucketMedia: env.S3_BUCKET_MEDIA,
    s3ForcePathStyle: env.S3_FORCE_PATH_STYLE,
    signing:
      env.CDN_SIGNING === "none"
        ? undefined
        : { signing: env.CDN_SIGNING, key: env.CDN_SIGNING_KEY!, keyId: env.CDN_SIGNING_KEY_ID },
  });
}

/** Builds the recommended Cloudflare Cache Rule settings for caching media host segments. */
export function getCloudflareCacheRule(cdnBaseUrl: string): CloudflareCacheRuleSpec {
  const normalized = normalizeBaseUrl(cdnBaseUrl);
  const host = new URL(normalized).hostname;
  return {
    ruleName: "Cache open-vod media segments",
    host,
    expression: `(http.host eq "${host}")`,
    cacheEligibility: "eligible_for_cache",
    edgeTtlMode: "respect_origin",
    browserTtlMode: "respect_origin",
    expectedSegmentCacheControl: "public, max-age=31536000, immutable",
  };
}

function replaceKeyPlaceholder(line: string, resolveKeyUri: (keyId: string) => string): string {
  const validateKeyUri = (uri: string): string => {
    if (!uri || /["\r\n]/.test(uri)) {
      throw new Error("Resolved key URI must be non-empty and must not contain quotes or newlines");
    }
    return uri;
  };

  if (line.includes(KEY_URI_PLACEHOLDER)) {
    const keyUri = validateKeyUri(resolveKeyUri("0"));
    return line.replaceAll(KEY_URI_PLACEHOLDER, keyUri);
  }

  const templateMatch = KEY_TEMPLATE_PLACEHOLDER_RE.exec(line);
  if (templateMatch) {
    const keyId = templateMatch[1] ?? "0";
    const keyUri = validateKeyUri(resolveKeyUri(keyId));
    return line.replace(KEY_TEMPLATE_PLACEHOLDER_RE, keyUri);
  }

  return line;
}

/**
 * Renders a packaged HLS media playlist template for a playback session.
 * Segment URIs are resolved dynamically via the configured CDN driver so changing CDN
 * only requires restarting the API without repackaging.
 */
export function renderMediaPlaylist(options: RenderMediaPlaylistOptions): string {
  const prefix = options.mediaPrefix
    ? normalizeObjectPath(options.mediaPrefix, true)
    : "";

  const lines = options.template.split(/\r?\n/);
  const rendered = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return line;
    }

    if (trimmed.startsWith("#EXT-X-KEY")) {
      return replaceKeyPlaceholder(line, options.resolveKeyUri);
    }

    if (trimmed.startsWith("#")) {
      return line;
    }

    if (ABSOLUTE_SCHEME_RE.test(trimmed)) {
      throw new Error(`Playlist template must use relative segment paths, got "${trimmed}"`);
    }

    const relativeSegment = normalizeObjectPath(trimmed, false);
    const objectKey = prefix ? `${prefix}/${relativeSegment}` : relativeSegment;
    const url = options.cdn.resolveUrl(objectKey);
    return options.segmentQuery ? `${url}?${options.segmentQuery}` : url;
  });

  return rendered.join("\n");
}

/** Extracts all media segment URLs from a rendered HLS media playlist. */
export function extractPlaylistSegmentUrls(playlist: string): string[] {
  return playlist
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}
