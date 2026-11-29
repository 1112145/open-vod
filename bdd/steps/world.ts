import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { S3Client } from "@aws-sdk/client-s3";
import { setWorldConstructor } from "@cucumber/cucumber";
import { Pool } from "pg";
import { PgBoss } from "pg-boss";
import type { Browser, BrowserContext, Page } from "playwright";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export interface LastHttpResponse {
  status: number;
  body: string;
  headers: Headers;
}

export interface PackagedSegmentFixture {
  plaintext: Buffer;
  ciphertext: Buffer;
  iv: Buffer;
  contentKey: Buffer;
}

export interface ApiProcessStartOutcome {
  exited: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

async function reserveEphemeralPort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const server = createNetServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Failed to allocate ephemeral port"));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolvePort(port);
      });
    });
  });
}

export class OpenVodWorld {
  apiUrl = process.env.OPEN_VOD_API_URL ?? "http://127.0.0.1:3000";
  dashboardUrl = process.env.OPEN_VOD_DASHBOARD_URL ?? "http://127.0.0.1:5173";
  playerUrl = process.env.OPEN_VOD_PLAYER_URL ?? "http://127.0.0.1:5174";
  databaseUrl =
    process.env.OPEN_VOD_DATABASE_URL ??
    "postgres://openvod:openvod@127.0.0.1:5432/openvod";
  s3Endpoint = process.env.OPEN_VOD_S3_ENDPOINT ?? "http://127.0.0.1:3900";
  seaweedfsS3Endpoint =
    process.env.OPEN_VOD_SEAWEEDFS_S3_ENDPOINT ?? "http://127.0.0.1:8333";
  s3Region = process.env.S3_REGION ?? "garage";
  s3AccessKeyId = process.env.S3_ACCESS_KEY_ID ?? "GK000000000000000000000001";
  s3SecretAccessKey =
    process.env.S3_SECRET_ACCESS_KEY ??
    "0000000000000000000000000000000000000000000000000000000000000000";
  s3BucketPrivate = process.env.S3_BUCKET_PRIVATE ?? "open-vod-private";
  s3BucketMedia = process.env.S3_BUCKET_MEDIA ?? "open-vod-media";
  garageAdminUrl =
    process.env.OPEN_VOD_GARAGE_ADMIN_URL ?? "http://127.0.0.1:3903";
  garageWebUrl =
    process.env.OPEN_VOD_GARAGE_WEB_URL ?? "http://127.0.0.1:3902";
  composeProject = process.env.OPEN_VOD_COMPOSE_PROJECT ?? "open-vod-bdd";

  lastResponse?: LastHttpResponse;
  postgresStopped = false;
  scaledWorkers = false;

  currentVideoId?: string | undefined;
  currentJobId?: string | undefined;
  batchVideoIds: string[] = [];
  batchJobIds: string[] = [];

  private pool?: Pool | undefined;
  private s3?: S3Client | undefined;
  private boss?: PgBoss | undefined;

  apiEnvOverrides: Record<string, string | undefined> = {};
  apiProcess?: ChildProcess | undefined;
  spawnedApiUrl?: string | undefined;
  apiStartResult?: ApiProcessStartOutcome | undefined;

  storageContractProvider?: string | undefined;
  storageContractForcePathStyle?: boolean | undefined;
  storageContractResult?: Record<string, unknown> | undefined;
  presignedPartUrl?: string | undefined;
  presignedBucketName?: string | undefined;
  privateAccessCheck?: { status: number; denied: boolean; webStatus?: number } | undefined;

  localMediaServer?: HttpServer | undefined;
  localMediaBaseUrl?: string | undefined;
  packagedSegments = new Map<string, PackagedSegmentFixture>();
  packagedTemplate?: string | undefined;
  packagedTemplateSnapshot?: string | undefined;
  generatedMediaPlaylist?: string | undefined;
  previousMediaPlaylist?: string | undefined;

  browser?: Browser;
  context?: BrowserContext;
  page?: Page;
  pageErrors: string[] = [];

  buildApiEnv(
    overrides: Record<string, string | undefined> = this.apiEnvOverrides,
  ): Record<string, string | undefined> {
    const base: Record<string, string | undefined> = {
      NODE_ENV: "test",
      PORT: "3000",
      DATABASE_URL: this.databaseUrl,
      KEY_ENCRYPTION_KEY:
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      STORAGE_DRIVER: "s3",
      S3_ENDPOINT: this.s3Endpoint,
      S3_REGION: "garage",
      S3_ACCESS_KEY_ID: "GK000000000000000000000001",
      S3_SECRET_ACCESS_KEY:
        "0000000000000000000000000000000000000000000000000000000000000000",
      S3_BUCKET_PRIVATE: "open-vod-private",
      S3_BUCKET_MEDIA: "open-vod-media",
      S3_FORCE_PATH_STYLE: "true",
      CDN_DRIVER: "generic",
      CDN_BASE_URL: "http://127.0.0.1:13902",
      AUTH_PROVIDERS: "local",
      AUTH_DISABLE_DEFAULT: "false",
    };

    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) {
        delete base[key];
      } else {
        base[key] = value;
      }
    }

    return base;
  }

  async startApiProcess(
    overrides: Record<string, string | undefined> = this.apiEnvOverrides,
    timeoutMs = 15_000,
  ): Promise<ApiProcessStartOutcome> {
    await this.stopApiProcess();

    const port = await reserveEphemeralPort();
    const apiEnv = this.buildApiEnv({ ...overrides, PORT: String(port) });
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...apiEnv,
      NODE_OPTIONS: "",
    };
    for (const [key, value] of Object.entries(apiEnv)) {
      if (value === undefined) {
        delete childEnv[key];
      }
    }

    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--conditions=development", "src/index.ts"],
      {
        cwd: resolve(repoRoot, "apps/api"),
        env: childEnv,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    const exitPromise = new Promise<number | null>((resolveExit) => {
      child.once("exit", (code) => resolveExit(code));
    });

    const healthUrl = `http://127.0.0.1:${port}/healthz`;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const earlyExit = await Promise.race([
        exitPromise.then((code) => ({ exited: true as const, code })),
        new Promise<{ exited: false }>((r) => setTimeout(() => r({ exited: false }), 100)),
      ]);

      if (earlyExit.exited) {
        const outcome: ApiProcessStartOutcome = {
          exited: true,
          exitCode: earlyExit.code,
          stdout,
          stderr,
        };
        this.apiStartResult = outcome;
        return outcome;
      }

      try {
        const res = await fetch(healthUrl);
        if (res.status === 200) {
          this.apiProcess = child;
          this.spawnedApiUrl = `http://127.0.0.1:${port}`;
          const outcome: ApiProcessStartOutcome = {
            exited: false,
            exitCode: null,
            stdout,
            stderr,
          };
          this.apiStartResult = outcome;
          return outcome;
        }
      } catch {
        // Retry until API listens or exits
      }
    }

    child.kill("SIGKILL");
    throw new Error(
      `API process timed out after ${timeoutMs}ms (stdout=${stdout}, stderr=${stderr})`,
    );
  }

  async stopApiProcess(): Promise<void> {
    const child = this.apiProcess;
    this.apiProcess = undefined;
    this.spawnedApiUrl = undefined;
    if (!child || child.exitCode !== null) {
      return;
    }

    await new Promise<void>((resolveStop) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolveStop();
      }, 3000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolveStop();
      });
      child.kill("SIGTERM");
    });
  }

  async startLocalMediaServer(): Promise<string> {
    await this.stopLocalMediaServer();

    const server = createHttpServer((req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
      const fixture = this.packagedSegments.get(urlPath);
      if (!fixture) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "video/mp2t");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.end(fixture.ciphertext);
    });

    await new Promise<void>((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolveListen());
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Failed to bind local media server");
    }

    this.localMediaServer = server;
    this.localMediaBaseUrl = `http://127.0.0.1:${address.port}`;
    return this.localMediaBaseUrl;
  }

  async stopLocalMediaServer(): Promise<void> {
    const server = this.localMediaServer;
    this.localMediaServer = undefined;
    this.localMediaBaseUrl = undefined;
    if (!server) {
      return;
    }
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    });
  }

  getPool(): Pool {
    if (!this.pool) {
      this.pool = new Pool({
        connectionString: this.databaseUrl,
        connectionTimeoutMillis: 3000,
      });
    }
    return this.pool;
  }

  getS3(): S3Client {
    if (!this.s3) {
      this.s3 = new S3Client({
        endpoint: this.s3Endpoint,
        region: this.s3Region,
        forcePathStyle: true,
        credentials: {
          accessKeyId: this.s3AccessKeyId,
          secretAccessKey: this.s3SecretAccessKey,
        },
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
    }
    return this.s3;
  }

  async getBoss(): Promise<PgBoss> {
    if (!this.boss) {
      this.boss = new PgBoss({
        connectionString: this.databaseUrl,
        migrate: false,
        supervise: false,
        schedule: false,
        registerInstance: false,
      });
      await this.boss.start();
    }
    return this.boss;
  }

  async cleanupResources(): Promise<void> {
    if (this.boss) {
      await this.boss.stop({ graceful: false }).catch(() => {});
      this.boss = undefined;
    }
    if (this.pool) {
      await this.pool.end().catch(() => {});
      this.pool = undefined;
    }
    if (this.s3) {
      this.s3.destroy();
      this.s3 = undefined;
    }
  }

  async waitForProcessingReady(timeoutMs = 30_000): Promise<void> {
    const pool = this.getPool();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await pool.query<{
          jobs_table: string | null;
          pgboss_queue: string | null;
          queue_count: string | null;
        }>(`
          SELECT
            to_regclass('public.jobs')::text AS jobs_table,
            to_regclass('pgboss.queue')::text AS pgboss_queue,
            CASE WHEN to_regclass('pgboss.queue') IS NOT NULL
              THEN (SELECT COUNT(*)::text FROM pgboss.queue WHERE name IN ('transcode', 'package'))
              ELSE '0'
            END AS queue_count
        `);
        const row = res.rows[0];
        if (row?.jobs_table && row.pgboss_queue && Number(row.queue_count) >= 2) {
          return;
        }
      } catch {
        // Worker is still initializing pg-boss and schema
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error("Worker did not initialize Postgres queues and jobs tables in time");
  }

  runCompose(args: string[]): void {
    const result = spawnSync(
      "docker",
      [
        "compose",
        "-p",
        this.composeProject,
        "-f",
        "deploy/compose/docker-compose.yml",
        "-f",
        "deploy/compose/docker-compose.test.yml",
        "--profile",
        "local-s3",
        "--profile",
        "seaweedfs",
        ...args,
      ],
      {
        cwd: repoRoot,
        stdio: "pipe",
        encoding: "utf8",
      },
    );
    if (result.status !== 0) {
      throw new Error(
        `docker compose ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
      );
    }
  }

  async waitForReady(timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${this.apiUrl}/readyz`);
        if (res.status === 200) return;
      } catch {
        // Retry until ready
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`API did not become ready at ${this.apiUrl}/readyz`);
  }
}

setWorldConstructor(OpenVodWorld);
