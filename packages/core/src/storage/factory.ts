import type { AppEnv } from "../env.js";
import { S3StorageDriver } from "./s3.js";
import type { ObjectStorage } from "./types.js";

export type StorageEnvConfig = Pick<
  AppEnv,
  | "STORAGE_DRIVER"
  | "S3_ENDPOINT"
  | "S3_REGION"
  | "S3_ACCESS_KEY_ID"
  | "S3_SECRET_ACCESS_KEY"
  | "S3_BUCKET_PRIVATE"
  | "S3_BUCKET_MEDIA"
  | "S3_FORCE_PATH_STYLE"
>;

/** Instantiates the configured storage driver from validated environment variables. */
export function createStorageDriver(env: StorageEnvConfig): ObjectStorage {
  switch (env.STORAGE_DRIVER) {
    case "s3":
      return new S3StorageDriver({
        endpoint: env.S3_ENDPOINT,
        region: env.S3_REGION,
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
        privateBucket: env.S3_BUCKET_PRIVATE,
        mediaBucket: env.S3_BUCKET_MEDIA,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      });
    default: {
      const exhaustive: never = env.STORAGE_DRIVER;
      throw new Error(`Unsupported STORAGE_DRIVER: ${String(exhaustive)}`);
    }
  }
}
