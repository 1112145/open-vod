import { existsSync } from "node:fs";

// Values already in the environment win over the .env file.
if (existsSync(".env")) process.loadEnvFile(".env");

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return value;
}

function optional(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

const kek = Buffer.from(required("KEY_ENCRYPTION_KEY"), "base64");
if (kek.length !== 32) throw new Error("KEY_ENCRYPTION_KEY must be 32 random bytes, base64-encoded");

export const config = {
  port: Number(optional("PORT", "8080")),
  publicUrl: optional("PUBLIC_URL", "http://localhost:8080").replace(/\/$/, ""),
  apiKey: required("API_KEY"),
  embedSecret: required("EMBED_SECRET"),
  kek,
  devTools: process.env.DEV_TOOLS === "true",
  frameAncestors: optional("FRAME_ANCESTORS", "'self'"),
  sessionTtlSeconds: Number(optional("SESSION_TTL_SECONDS", "14400")),
  dataDir: optional("DATA_DIR", "./data"),
  mediaBaseUrl: (process.env.MEDIA_BASE_URL || "").replace(/\/$/, ""),
  minPartMiB: Number(optional("UPLOAD_MIN_PART_MIB", "16")),
  s3: {
    endpoint: process.env.S3_ENDPOINT || undefined,
    region: optional("S3_REGION", "auto"),
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
    accessKeyId: required("S3_ACCESS_KEY_ID"),
    secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
    privateBucket: required("S3_PRIVATE_BUCKET"),
    mediaBucket: required("S3_MEDIA_BUCKET"),
  },
};
