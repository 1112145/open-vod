import { z } from "zod";
import {
  CLOUDFLARE_R2_ONLY_ERROR,
  deriveS3MediaBaseUrl,
  isCloudflareR2Endpoint,
  isValidHttpUrl,
} from "./cdn.js";
import { parseMasterKey } from "./crypto.js";
import { CdnDriverSchema, StorageDriverSchema } from "./schemas.js";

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

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    KEY_ENCRYPTION_KEY: MasterKeyStringSchema,
    STORAGE_DRIVER: StorageDriverSchema.default("s3"),
    S3_ENDPOINT: z.string().min(1, "S3_ENDPOINT is required"),
    S3_REGION: z.string().min(1).default("garage"),
    S3_ACCESS_KEY_ID: z.string().min(1, "S3_ACCESS_KEY_ID is required"),
    S3_SECRET_ACCESS_KEY: z.string().min(1, "S3_SECRET_ACCESS_KEY is required"),
    S3_BUCKET_PRIVATE: z.string().min(1, "S3_BUCKET_PRIVATE is required"),
    S3_BUCKET_MEDIA: z.string().min(1, "S3_BUCKET_MEDIA is required"),
    S3_FORCE_PATH_STYLE: BooleanStringSchema,
    CDN_DRIVER: CdnDriverSchema.default("generic"),
    CDN_BASE_URL: OptionalTrimmedStringSchema,
    AUTH_PROVIDERS: z.string().default("local"),
    AUTH_DISABLE_DEFAULT: BooleanStringSchema,
    WORKER_CONCURRENCY: z.coerce.number().int().positive().default(1),
    WORKER_POLL_INTERVAL_SECONDS: z.coerce.number().min(0.5).default(2),
    MAX_VIDEO_DURATION_SECONDS: z.coerce.number().int().positive().default(14_400),
  })
  .superRefine((data, ctx) => {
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
