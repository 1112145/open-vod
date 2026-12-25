import { createServer } from "node:http";
import {
  createDbPool,
  createStorageDriver,
  parseEnv,
  S3StorageDriver,
  verifyOrInitMasterKeyCheck,
  type AppEnv,
} from "@open-vod/core";
import { checkEncoder, readEncoder } from "./encoder.js";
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

let ready = false;

/** Answers container health checks. Off by default, so several workers can share one machine. */
const healthServer = createServer((_req, res) => {
  void (async () => {
    const healthy =
      ready &&
      (await pool.query("SELECT 1").then(
        () => true,
        () => false,
      ));
    res.writeHead(healthy ? 200 : 503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: healthy ? "ok" : "unavailable" }));
  })();
});

async function start(): Promise<void> {
  if (env.WORKER_HEALTH_PORT > 0) healthServer.listen(env.WORKER_HEALTH_PORT);
  await checkEncoder(readEncoder(env));
  await verifyOrInitMasterKeyCheck(pool, env.KEY_ENCRYPTION_KEY);
  await runtime.start();
  ready = true;
  if (env.WORKER_IDLE_EXIT_SECONDS > 0) {
    setInterval(() => {
      if (runtime.idleSeconds() >= env.WORKER_IDLE_EXIT_SECONDS) void shutdown("no work");
    }, 1000);
  }
  console.log(
    `open-vod worker "${runtime.workerId}" ready (${WORKER_QUEUES.length} queues registered, concurrency=${env.WORKER_CONCURRENCY})`,
  );
}

let shuttingDown = false;
async function shutdown(reason: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Stopping worker: ${reason}`);
  ready = false;
  healthServer.close();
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
