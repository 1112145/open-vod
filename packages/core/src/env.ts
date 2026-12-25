import { z } from "zod";
import {
  CLOUDFLARE_R2_ONLY_ERROR,
  deriveS3MediaBaseUrl,
  isCloudflareR2Endpoint,
  isValidHttpUrl,
} from "./cdn.js";
import { parseSigningPrivateKey } from "./cdn-signing.js";
import { parseMasterKey } from "./crypto.js";
import { isLoopbackHost } from "./net.js";
import { type CdnDriver, CdnDriverSchema, type CdnSigning, CdnSigningSchema, StorageDriverSchema } from "./schemas.js";
import { parseByteSize, parseDurationSeconds } from "./units.js";

const BooleanStringSchema = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const OptionalTrimmedStringSchema = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  });

/** Compose passes unset optional variables as empty strings, so empty means "use the default". */
function withDefault(fallback: string) {
  return z
    .string()
    .optional()
    .transform((value) => value?.trim() || fallback);
}

function parsedString(fallback: string, parse: (raw: string) => number) {
  return withDefault(fallback).transform((value, ctx) => {
    try {
      return parse(value);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        message: error instanceof Error ? error.message : "Invalid value",
      });
      return z.NEVER;
    }
  });
}

const byteSize = (fallback: string) => parsedString(fallback, parseByteSize);
const duration = (fallback: string) => parsedString(fallback, parseDurationSeconds);

const publicUrl = (fallback: string) =>
  withDefault(fallback).transform((value, ctx) => {
    if (!isValidHttpUrl(value)) {
      ctx.addIssue({
        code: "custom",
        message: "must be a valid http(s) URL without query or fragment",
      });
      return z.NEVER;
    }
    return value.replace(/\/+$/, "");
  });

const nonNegativeInteger = (fallback: string) =>
  withDefault(fallback).transform(Number).pipe(z.number().int().nonnegative());
const positiveInteger = (fallback: string) =>
  withDefault(fallback).transform(Number).pipe(z.number().int().positive());

export const X264_PRESETS = [
  "ultrafast",
  "superfast",
  "veryfast",
  "faster",
  "fast",
  "medium",
  "slow",
  "slower",
  "veryslow",
] as const;
export type X264Preset = (typeof X264_PRESETS)[number];

/** What encodes the renditions: the processor, or an NVIDIA graphics card. */
export const TRANSCODERS = ["ffmpeg", "ffmpeg-nvenc"] as const;
export type Transcoder = (typeof TRANSCODERS)[number];

/** The ways to sign segment URLs that something in front of the bucket can check. */
const SIGNINGS: Record<CdnDriver, readonly CdnSigning[]> = {
  none: ["none"],
  generic: ["none", "hmac"],
  cloudflare: ["none", "hmac"],
  cloudfront: ["none", "cloudfront"],
  bunny: ["none", "bunny"],
};

/** The secrets of deploy/compose/.env.example, which everybody can read. */
const EXAMPLE_SECRETS = {
  KEY_ENCRYPTION_KEY: "0123456789abcdef".repeat(4),
  S3_SECRET_ACCESS_KEY: "0".repeat(64),
} as const;

const MasterKeyStringSchema = z
  .string()
  .min(1, "KEY_ENCRYPTION_KEY is required")
  .superRefine((value, ctx) => {
    try {
      parseMasterKey(value);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        message: error instanceof Error ? error.message : "Invalid KEY_ENCRYPTION_KEY",
      });
    }
  });

export const MigrationEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
});

export type MigrationEnv = z.infer<typeof MigrationEnvSchema>;

const booleanFlag = (fallback: "true" | "false") =>
  withDefault(fallback)
    .pipe(z.enum(["true", "false"]))
    .transform((value) => value === "true");

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    KEY_ENCRYPTION_KEY: MasterKeyStringSchema,
    STORAGE_DRIVER: StorageDriverSchema.default("s3"),
    S3_ENDPOINT: z.string().min(1, "S3_ENDPOINT is required"),
    S3_PUBLIC_ENDPOINT: OptionalTrimmedStringSchema,
    S3_REGION: z.string().min(1).default("garage"),
    S3_ACCESS_KEY_ID: z.string().min(1, "S3_ACCESS_KEY_ID is required"),
    S3_SECRET_ACCESS_KEY: z.string().min(1, "S3_SECRET_ACCESS_KEY is required"),
    S3_BUCKET_PRIVATE: z.string().min(1, "S3_BUCKET_PRIVATE is required"),
    S3_BUCKET_MEDIA: z.string().min(1, "S3_BUCKET_MEDIA is required"),
    S3_FORCE_PATH_STYLE: BooleanStringSchema,
    S3_MANAGE_CORS: booleanFlag("true"),
    CDN_DRIVER: CdnDriverSchema.default("generic"),
    CDN_BASE_URL: OptionalTrimmedStringSchema,
    CDN_SIGNING: withDefault("none").pipe(CdnSigningSchema),
    CDN_SIGNING_KEY: OptionalTrimmedStringSchema,
    CDN_SIGNING_KEY_ID: OptionalTrimmedStringSchema,
    CDN_ZONE_ID: OptionalTrimmedStringSchema,
    CDN_API_TOKEN: OptionalTrimmedStringSchema,
    /** Only for tests: where the purge API of the CDN listens instead. */
    CDN_API_URL: OptionalTrimmedStringSchema,
    PUBLIC_API_URL: publicUrl("http://localhost:3000"),
    PUBLIC_DASHBOARD_URL: publicUrl("http://localhost:5173"),
    PUBLIC_PLAYER_URL: publicUrl("http://localhost:5174"),
    TRUSTED_PROXIES: withDefault("private"),
    ALLOWED_PRIVATE_HOSTS: withDefault("").transform((value) =>
      value
        .split(",")
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
    ),
    MAX_UPLOAD_SIZE: byteSize("500GiB"),
    UPLOAD_EXPIRES_AFTER: duration("7d"),
    TUS_ENABLED: booleanFlag("false"),
    DELETED_VIDEO_RETENTION: duration("7d"),
    AUDIT_LOG_RETENTION: duration("365d"),
    SESSION_IDLE_TIMEOUT: duration("24h"),
    SESSION_MAX_AGE: duration("14d"),
    PLAYBACK_SESSION_MAX_TTL: duration("24h"),
    KEY_REQUESTS_PER_MINUTE: positiveInteger("60"),
    KEY_ROTATION_SEGMENTS: nonNegativeInteger("0"),
    EARLY_PLAYBACK_MIN_SECONDS: nonNegativeInteger("60"),
    ENCODING_CHUNK_SECONDS: nonNegativeInteger("0"),
    TRANSCODER: withDefault("ffmpeg").pipe(z.enum(TRANSCODERS)),
    TRANSCODE_PRESET: withDefault("veryfast").pipe(z.enum(X264_PRESETS)),
    AUTH_RECHECK_INTERVAL: duration("15m"),
    SMTP_URL: OptionalTrimmedStringSchema,
    SMTP_FROM: OptionalTrimmedStringSchema,
    AUTH_PROVIDERS: z.string().default("local"),
    AUTH_DISABLE_DEFAULT: BooleanStringSchema,
    WORKER_CONCURRENCY: z.coerce.number().int().positive().default(1),
    WORKER_IDLE_EXIT_SECONDS: nonNegativeInteger("0"),
    WORKER_POLL_INTERVAL_SECONDS: z.coerce.number().min(0.5).default(2),
    WORKER_HEALTH_PORT: withDefault("0").transform(Number).pipe(z.number().int().min(0).max(65_535)),
    MAX_VIDEO_DURATION_SECONDS: z.coerce.number().int().positive().default(14_400),
  })
  .superRefine((data, ctx) => {
    const isLocal = [data.PUBLIC_API_URL, data.PUBLIC_DASHBOARD_URL, data.PUBLIC_PLAYER_URL].every(
      (url) => isLoopbackHost(new URL(url).hostname),
    );
    if (!isLocal && data.NODE_ENV !== "test") {
      for (const [name, example] of Object.entries(EXAMPLE_SECRETS)) {
        if (data[name as keyof typeof EXAMPLE_SECRETS] !== example) continue;
        ctx.addIssue({
          code: "custom",
          path: [name],
          message:
            "is still the example from .env.example, which is only safe on localhost. Create your own with: openssl rand -hex 32",
        });
      }
    }

    if ((data.SMTP_URL === undefined) !== (data.SMTP_FROM === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: [data.SMTP_URL === undefined ? "SMTP_URL" : "SMTP_FROM"],
        message: "SMTP_URL and SMTP_FROM belong together: set both or neither",
      });
    }
    if (data.SMTP_URL !== undefined && !/^smtps?:\/\/[^/]/.test(data.SMTP_URL)) {
      ctx.addIssue({
        code: "custom",
        path: ["SMTP_URL"],
        message: "must look like smtps://user:password@mail.example.com",
      });
    }

    if (data.CDN_DRIVER !== "none" && !data.CDN_BASE_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["CDN_BASE_URL"],
        message: "CDN_BASE_URL is required",
      });
    } else if (data.CDN_BASE_URL !== undefined && !isValidHttpUrl(data.CDN_BASE_URL)) {
      ctx.addIssue({
        code: "custom",
        path: ["CDN_BASE_URL"],
        message: "CDN_BASE_URL must be a valid http(s) URL without query or fragment",
      });
    }

    const refuse = (name: string, message: string): void =>
      ctx.addIssue({ code: "custom", path: [name], message });
    if (!SIGNINGS[data.CDN_DRIVER].includes(data.CDN_SIGNING)) {
      const allowed = SIGNINGS[data.CDN_DRIVER].join(" or ");
      refuse("CDN_SIGNING", `must be ${allowed} with CDN_DRIVER=${data.CDN_DRIVER}`);
    } else if (data.CDN_SIGNING !== "none" && !data.CDN_SIGNING_KEY) {
      refuse("CDN_SIGNING_KEY", `is required with CDN_SIGNING=${data.CDN_SIGNING}`);
    } else if (data.CDN_SIGNING === "hmac" && data.CDN_SIGNING_KEY!.length < 32) {
      refuse("CDN_SIGNING_KEY", "is too short. Create one with: openssl rand -hex 32");
    } else if (data.CDN_SIGNING === "cloudfront") {
      if (!data.CDN_SIGNING_KEY_ID) {
        refuse("CDN_SIGNING_KEY_ID", "is required with CDN_SIGNING=cloudfront");
      }
      try {
        parseSigningPrivateKey(data.CDN_SIGNING_KEY!);
      } catch (error) {
        refuse("CDN_SIGNING_KEY", (error as Error).message);
      }
    }
    if (data.CDN_DRIVER === "cloudflare" && !data.CDN_ZONE_ID !== !data.CDN_API_TOKEN) {
      refuse(
        data.CDN_ZONE_ID ? "CDN_API_TOKEN" : "CDN_ZONE_ID",
        "CDN_ZONE_ID and CDN_API_TOKEN belong together: set both or neither",
      );
    }

    if (data.S3_PUBLIC_ENDPOINT !== undefined && !isValidHttpUrl(data.S3_PUBLIC_ENDPOINT)) {
      ctx.addIssue({
        code: "custom",
        path: ["S3_PUBLIC_ENDPOINT"],
        message: "must be a valid http(s) URL without query or fragment",
      });
    }

    if (data.CDN_DRIVER === "cloudflare" && !isCloudflareR2Endpoint(data.S3_ENDPOINT)) {
      ctx.addIssue({
        code: "custom",
        path: ["S3_ENDPOINT"],
        message: CLOUDFLARE_R2_ONLY_ERROR,
      });
    }

    if (data.CDN_DRIVER === "none" && !data.CDN_BASE_URL) {
      try {
        deriveS3MediaBaseUrl({
          endpoint: data.S3_ENDPOINT,
          bucket: data.S3_BUCKET_MEDIA,
          forcePathStyle: data.S3_FORCE_PATH_STYLE,
        });
      } catch (error) {
        ctx.addIssue({
          code: "custom",
          path: ["S3_ENDPOINT"],
          message:
            error instanceof Error
              ? error.message
              : 'Invalid S3 settings for CDN_DRIVER="none"',
        });
      }
    }
  });

export type AppEnv = z.infer<typeof EnvSchema>;

function formatZodIssues(issues: z.ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`).join("; ");
}

/** Parses and validates runtime environment variables at service startup. */
export function parseEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration: ${formatZodIssues(result.error.issues)}`);
  }
  return result.data;
}

/** Parses and validates minimal database environment configuration for migrations. */
export function parseMigrationEnv(
  source: Record<string, string | undefined> = process.env,
): MigrationEnv {
  const result = MigrationEnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration: ${formatZodIssues(result.error.issues)}`);
  }
  return result.data;
}
