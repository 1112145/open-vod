import { z } from "zod";
import { CdnDriverSchema, StorageDriverSchema } from "./schemas.js";

const BooleanStringSchema = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

export const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  KEY_ENCRYPTION_KEY: z.string().min(1, "KEY_ENCRYPTION_KEY is required"),
  STORAGE_DRIVER: StorageDriverSchema.default("s3"),
  S3_ENDPOINT: z.string().min(1, "S3_ENDPOINT is required"),
  S3_REGION: z.string().min(1).default("garage"),
  S3_ACCESS_KEY_ID: z.string().min(1, "S3_ACCESS_KEY_ID is required"),
  S3_SECRET_ACCESS_KEY: z.string().min(1, "S3_SECRET_ACCESS_KEY is required"),
  S3_BUCKET_PRIVATE: z.string().min(1, "S3_BUCKET_PRIVATE is required"),
  S3_BUCKET_MEDIA: z.string().min(1, "S3_BUCKET_MEDIA is required"),
  S3_FORCE_PATH_STYLE: BooleanStringSchema,
  CDN_DRIVER: CdnDriverSchema.default("generic"),
  CDN_BASE_URL: z.string().min(1, "CDN_BASE_URL is required"),
  AUTH_PROVIDERS: z.string().default("local"),
  AUTH_DISABLE_DEFAULT: BooleanStringSchema,
});

export type AppEnv = z.infer<typeof EnvSchema>;

/** Parses and validates runtime environment variables at service startup. */
export function parseEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}
