import { serve } from "@hono/node-server";
import {
  type AppEnv,
  type AuthSettings,
  createCdnClientFromEnv,
  createDbPool,
  createStorageDriver,
  parseAuthSettings,
  parseEnv,
  parseMasterKey,
} from "@open-vod/core";
import { PgBoss } from "pg-boss";
import { createApp } from "./app.js";
import { parseTrustedProxies } from "./client-ip.js";
import { createMailer } from "./mailer.js";
import { collectMetrics } from "./metrics.js";
import { createProviders, type Providers } from "./providers.js";
import type { ApiServices } from "./services.js";
import { configureBucketCors, prepareInstance, verifyApiStartup } from "./startup.js";

let env: AppEnv;
let auth: AuthSettings;
let providers: Providers;
let trustedProxies: ApiServices["trustedProxies"];
try {
  env = parseEnv();
  auth = parseAuthSettings();
  trustedProxies = parseTrustedProxies(env.TRUSTED_PROXIES);
  providers = createProviders(auth, env.TRUSTED_PROXIES);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const masterKey = parseMasterKey(env.KEY_ENCRYPTION_KEY);
const storage = createStorageDriver(env);
const publicStorage = createStorageDriver({
  ...env,
  S3_ENDPOINT: env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT,
});
const pool = createDbPool(env.DATABASE_URL, { connectionTimeoutMillis: 2000 });
pool.on("error", (error: Error) => {
  console.error("Postgres pool error:", error.message);
});

// Only queues jobs. Workers run them, and take care of maintenance and schedules.
const boss = new PgBoss({
  db: { executeSql: (text, values) => pool.query(text, values) },
  supervise: false,
  schedule: false,
  registerInstance: false,
});
boss.on("error", (error: Error) => {
  console.error("pg-boss error:", error.message);
});

const counters = { keyRequests: 0, rejectedTokens: 0 };

let server: ReturnType<typeof serve> | undefined;

async function start(): Promise<void> {
  await verifyApiStartup(pool, env.KEY_ENCRYPTION_KEY);
  await prepareInstance(pool, boss, masterKey);

  const app = createApp({
    checkDb: async () => {
      await pool.query("SELECT 1");
      return true;
    },
    getMetrics: () => collectMetrics(pool, counters),
    services: {
      env,
      pool,
      boss,
      storage,
      publicStorage,
      cdn: createCdnClientFromEnv(env),
      masterKey,
      auth,
      ...providers,
      trustedProxies,
      mailer: createMailer(env),
      counters,
    },
  });

  server = serve(
    {
      fetch: app.fetch,
      port: env.PORT,
      // Node.js gives up on a request after 5 minutes, but a file sent with TUS may take hours.
      // Clients that send nothing are cut off by the TUS routes.
      serverOptions: env.TUS_ENABLED ? { requestTimeout: 0 } : {},
    },
    (info) => {
      console.log(`open-vod api listening on http://0.0.0.0:${info.port}`);
    },
  );

  if (env.S3_MANAGE_CORS) {
    void configureBucketCors(storage, env);
  }
}

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down api...`);
  // Let running requests finish, so replacing a container does not break playback.
  await new Promise<void>((resolve) => {
    if (!server) return resolve();
    const timer = setTimeout(resolve, 10_000);
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
    if ("closeIdleConnections" in server) server.closeIdleConnections();
  });
  await boss.stop({ graceful: false }).catch(() => {});
  storage.destroy();
  publicStorage.destroy();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

start().catch(async (error: unknown) => {
  console.error("API startup failed:", error instanceof Error ? error.message : error);
  storage.destroy();
  publicStorage.destroy();
  await pool.end().catch(() => {});
  process.exit(1);
});
