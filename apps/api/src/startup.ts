import {
  type AppEnv,
  applyBucketCors,
  ensureDefaultLibrary,
  type ObjectStorage,
  prepareQueues,
  type QueryExecutor,
  requiredCorsRules,
  S3StorageDriver,
  verifyOrInitMasterKeyCheck,
} from "@open-vod/core";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";

/** Runs startup verification checks against Postgres before the HTTP server binds a port. */
export async function verifyApiStartup(
  db: QueryExecutor,
  keyEncryptionKey: string,
): Promise<void> {
  await verifyOrInitMasterKeyCheck(db, keyEncryptionKey);
}

/** Creates what a fresh install needs. Safe to repeat, and to run on several replicas at once. */
export async function prepareInstance(
  pool: Pool,
  boss: PgBoss,
  masterKey: Buffer,
): Promise<void> {
  await boss.start();
  await prepareQueues(boss);
  await ensureDefaultLibrary(pool, masterKey);
}

/**
 * Lets browsers upload to the private bucket and play from the media bucket. Storage that does
 * not allow this with the configured key only gets a warning with the rules to add by hand.
 */
export async function configureBucketCors(storage: ObjectStorage, env: AppEnv): Promise<void> {
  if (!(storage instanceof S3StorageDriver)) return;
  const rules = requiredCorsRules(env);
  try {
    await applyBucketCors(storage, rules);
  } catch (error) {
    console.warn(
      `Could not set the CORS rules of the buckets (${error instanceof Error ? error.message : String(error)}). ` +
        `Add these rules yourself and set S3_MANAGE_CORS=false:\n` +
        `${storage.resolveBucket("private")}: ${JSON.stringify(rules.private)}\n` +
        `${storage.resolveBucket("media")}: ${JSON.stringify(rules.media)}`,
    );
  }
}
