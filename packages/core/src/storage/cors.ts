import { PutBucketCorsCommand } from "@aws-sdk/client-s3";
import type { AppEnv } from "../env.js";
import type { S3StorageDriver } from "./s3.js";
import type { StorageBucket } from "./types.js";

export interface BucketCorsRule {
  AllowedOrigins: string[];
  AllowedMethods: string[];
  AllowedHeaders: string[];
  ExposeHeaders: string[];
  MaxAgeSeconds: number;
}

/**
 * The CORS rules browsers need: the dashboard uploads parts to the private bucket and reads their
 * ETag; the player reads encrypted segments from the media bucket.
 */
export function requiredCorsRules(
  env: Pick<AppEnv, "PUBLIC_DASHBOARD_URL" | "PUBLIC_PLAYER_URL">,
): Record<StorageBucket, BucketCorsRule[]> {
  const dashboardOrigin = new URL(env.PUBLIC_DASHBOARD_URL).origin;
  const playerOrigin = new URL(env.PUBLIC_PLAYER_URL).origin;
  return {
    private: [
      {
        AllowedOrigins: [dashboardOrigin],
        AllowedMethods: ["PUT"],
        AllowedHeaders: ["*"],
        ExposeHeaders: ["ETag"],
        MaxAgeSeconds: 3600,
      },
    ],
    media: [
      {
        AllowedOrigins: [playerOrigin],
        AllowedMethods: ["GET", "HEAD"],
        AllowedHeaders: ["*"],
        ExposeHeaders: ["Content-Length", "Content-Range", "ETag"],
        MaxAgeSeconds: 3600,
      },
    ],
  };
}

/** Writes the required CORS rules to both buckets. */
export async function applyBucketCors(
  storage: S3StorageDriver,
  rules: Record<StorageBucket, BucketCorsRule[]>,
): Promise<void> {
  for (const bucket of ["private", "media"] as const) {
    await storage.client.send(
      new PutBucketCorsCommand({
        Bucket: storage.resolveBucket(bucket),
        CORSConfiguration: { CORSRules: rules[bucket] },
      }),
    );
  }
}
