import {
  createDbPool,
  parseEnv,
  verifyOrInitMasterKeyCheck,
  type AppEnv,
} from "@open-vod/core";
import { PgBoss } from "pg-boss";
import { WORKER_QUEUES } from "./queues.js";

let env: AppEnv;
try {
  env = parseEnv();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const pool = createDbPool(env.DATABASE_URL, { connectionTimeoutMillis: 2000 });
pool.on("error", (error: Error) => {
  console.error("Postgres pool error:", error.message);
});

const boss = new PgBoss(env.DATABASE_URL);

boss.on("error", (error: Error) => {
  console.error("pg-boss error:", error);
});

async function start(): Promise<void> {
  await verifyOrInitMasterKeyCheck(pool, env.KEY_ENCRYPTION_KEY);
  await boss.start();

  for (const queue of WORKER_QUEUES) {
    await boss.createQueue(queue.deadLetter);
    await boss.createQueue(queue.name, {
      deadLetter: queue.deadLetter,
      retryLimit: queue.retryLimit,
      retryDelay: queue.retryDelay,
      retryBackoff: queue.retryBackoff,
      retryDelayMax: queue.retryDelayMax,
      warningQueueSize: queue.warningQueueSize,
    });
  }

  console.log(`open-vod worker ready (${WORKER_QUEUES.length} queues registered)`);
}

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, stopping worker...`);
  await boss.stop();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

start().catch(async (error: unknown) => {
  console.error("Worker startup failed:", error instanceof Error ? error.message : error);
  await pool.end().catch(() => {});
  process.exit(1);
});
