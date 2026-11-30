import { serve } from "@hono/node-server";
import {
  createCdnClientFromEnv,
  createDbPool,
  createStorageDriver,
  parseEnv,
  type AppEnv,
} from "@open-vod/core";
import { createApp } from "./app.js";
import { collectMetrics } from "./metrics.js";
import { verifyApiStartup } from "./startup.js";

let env: AppEnv;
try {
  env = parseEnv();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const cdn = createCdnClientFromEnv(env);
const storage = createStorageDriver(env);
const pool = createDbPool(env.DATABASE_URL, { connectionTimeoutMillis: 2000 });

pool.on("error", (error: Error) => {
  console.error("Postgres pool error:", error.message);
});

let server: ReturnType<typeof serve> | undefined;

async function start(): Promise<void> {
  await verifyApiStartup(pool, env.KEY_ENCRYPTION_KEY);

  const app = createApp({
    checkDb: async () => {
      await pool.query("SELECT 1");
      return true;
    },
    cdn,
    getMetrics: () => collectMetrics(pool),
    storage,
  });

  server = serve(
    {
      fetch: app.fetch,
      port: env.PORT,
    },
    (info) => {
      console.log(`open-vod api listening on http://0.0.0.0:${info.port}`);
    },
  );
}

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down api...`);
  server?.close();
  storage.destroy();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

start().catch(async (error: unknown) => {
  console.error("API startup failed:", error instanceof Error ? error.message : error);
  storage.destroy();
  await pool.end().catch(() => {});
  process.exit(1);
});
