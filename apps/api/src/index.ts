import { serve } from "@hono/node-server";
import { parseEnv } from "@open-vod/core";
import { Pool } from "pg";
import { createApp } from "./app.js";

const env = parseEnv();
const pool = new Pool({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 2000,
});

pool.on("error", (error: Error) => {
  console.error("Postgres pool error:", error.message);
});

const app = createApp({
  checkDb: async () => {
    await pool.query("SELECT 1");
    return true;
  },
});

const server = serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    console.log(`open-vod api listening on http://0.0.0.0:${info.port}`);
  },
);

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down api...`);
  server.close();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
