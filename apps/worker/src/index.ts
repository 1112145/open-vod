import {
  createDbPool,
  createStorageDriver,
  parseEnv,
  S3StorageDriver,
  verifyOrInitMasterKeyCheck,
  type AppEnv,
} from "@open-vod/core";
import { S3ObjectStore } from "./storage.js";
import { createWorkerRuntime } from "./worker.js";
import { WORKER_QUEUES } from "./queues.js";

let env: AppEnv;
try {
  env = parseEnv();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const storage = createStorageDriver(env);
if (!(storage instanceof S3StorageDriver)) {
  throw new Error(`The worker does not support STORAGE_DRIVER=${env.STORAGE_DRIVER}`);
}
const pool = createDbPool(env.DATABASE_URL, { connectionTimeoutMillis: 2000 });
pool.on("error", (error: Error) => {
  console.error("Postgres pool error:", error.message);
});

const store = new S3ObjectStore(storage.client);
const runtime = createWorkerRuntime({ env, pool, storage, store });

async function start(): Promise<void> {
  await verifyOrInitMasterKeyCheck(pool, env.KEY_ENCRYPTION_KEY);
  await runtime.start();
  console.log(
    `open-vod worker "${runtime.workerId}" ready (${WORKER_QUEUES.length} queues registered, concurrency=${env.WORKER_CONCURRENCY})`,
  );
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, stopping worker...`);
  await runtime.stop();
  storage.destroy();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

start().catch(async (error: unknown) => {
  console.error("Worker startup failed:", error instanceof Error ? error.message : error);
  storage.destroy();
  await pool.end().catch(() => {});
  process.exit(1);
});
