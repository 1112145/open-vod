import { type ChildProcess, spawn } from "node:child_process";
import {
  createServer as createHttpServer,
  request as httpRequest,
  type Server as HttpServer,
} from "node:http";
import { type AddressInfo, createServer as createNetServer } from "node:net";
import { resolve } from "node:path";
import { S3Client } from "@aws-sdk/client-s3";
import { setWorldConstructor, World } from "@cucumber/cucumber";
import {
  createApiKey,
  createLibrary,
  type LibraryRow,
  parseMasterKey,
  signEmbedToken,
  unwrapEmbedSecrets,
  uuidv7,
} from "@open-vod/core";
import { OpenVodClient, OpenVodError, type Video } from "@open-vod/sdk";
import { Pool } from "pg";
import { PgBoss } from "pg-boss";
import type { BrowserContext, FrameLocator, Page } from "playwright";
import { checkedFetch } from "../support/contract.js";
import { createDatabase, dropDatabase } from "../support/databases.js";
import type { HttpSession } from "../support/http-session.js";
import type { MockOidcProvider } from "../support/oidc-provider.js";
import {
  appEnv,
  composeArgs,
  repoRoot,
  runDocker,
  stackEnv,
  TEST_MASTER_KEY,
  TEST_S3_ACCESS_KEY_ID,
  TEST_S3_SECRET_ACCESS_KEY,
} from "../support/stack.js";
import { waitFor } from "../support/wait.js";

const stack = stackEnv();
const masterKey = parseMasterKey(TEST_MASTER_KEY);

export interface TestLibrary {
  row: LibraryRow;
  key: string;
}

export interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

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
    server.listen(0, () => {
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

export class OpenVodWorld extends World {
  /** The instance under test: the Compose stack, or the one `startInstance` started. */
  apiUrl = stack.OPEN_VOD_API_URL;
  dashboardUrl = stack.OPEN_VOD_DASHBOARD_URL;
  playerUrl = stack.OPEN_VOD_PLAYER_URL;
  mediaUrl = stack.OPEN_VOD_MEDIA_URL;
  databaseUrl = stack.OPEN_VOD_DATABASE_URL;
  s3Endpoint = stack.OPEN_VOD_S3_ENDPOINT;
  seaweedfsS3Endpoint = stack.OPEN_VOD_SEAWEEDFS_S3_ENDPOINT;
  s3Region = process.env.S3_REGION ?? "garage";
  s3AccessKeyId = process.env.S3_ACCESS_KEY_ID ?? TEST_S3_ACCESS_KEY_ID;
  s3SecretAccessKey = process.env.S3_SECRET_ACCESS_KEY ?? TEST_S3_SECRET_ACCESS_KEY;
  s3BucketPrivate = process.env.S3_BUCKET_PRIVATE ?? "open-vod-private";
  s3BucketMedia = process.env.S3_BUCKET_MEDIA ?? "open-vod-media";
  garageAdminUrl = stack.OPEN_VOD_GARAGE_ADMIN_URL;
  garageWebUrl = stack.OPEN_VOD_GARAGE_WEB_URL;
  composeProject = stack.OPEN_VOD_COMPOSE_PROJECT;

  /** Undone after the scenario, the last one first. */
  readonly cleanups: (() => Promise<void> | void)[] = [];

  // --- What the scenario talks about ---
  library!: TestLibrary;
  /** Libraries by the name the scenario uses. */
  readonly libraries = new Map<string, TestLibrary>();
  /** Video IDs by the name the scenario uses. */
  readonly videos = new Map<string, string>();
  readonly collections = new Map<string, string>();
  /** What the last request returned, whatever it was. */
  result: unknown;
  lastError?: OpenVodError | undefined;
  /** A status a request returned. Checked first, because the database may have moved on. */
  observedStatus?: string | undefined;
  embedToken?: string | undefined;
  session?: { id: string; token: string; manifestUrl: string } | undefined;
  readonly sessions = new Map<string, HttpSession>();
  provider?: MockOidcProvider | undefined;
  cliResult?: CliResult | undefined;
  /** The site that embeds the player. */
  pageOrigin = "https://learn.example.com";
  /** How often the player asked that site for a new token. */
  tokenRequests = 0;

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
  /** Everything the spawned API printed. */
  apiOutput = "";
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

  context?: BrowserContext;
  page?: Page;
  pageErrors: string[] = [];
  /** Requests of the page that got no answer, unless the page itself cancelled them. */
  failedRequests: string[] = [];

  buildApiEnv(
    overrides: Record<string, string | undefined> = this.apiEnvOverrides,
  ): Record<string, string | undefined> {
    const base: Record<string, string | undefined> = {
      ...appEnv(stack),
      NODE_ENV: "test",
      PORT: "3000",
      DATABASE_URL: this.databaseUrl,
      S3_ENDPOINT: this.s3Endpoint,
      // The containers set the rules; this process must not replace them with its own.
      S3_MANAGE_CORS: "false",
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
    timeoutMs = 30_000,
    port?: number,
  ): Promise<ApiProcessStartOutcome> {
    await this.stopApiProcess();

    port ??= await reserveEphemeralPort();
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

    this.apiOutput = "";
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
      this.apiOutput += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += chunk.toString();
      this.apiOutput += chunk.toString();
    });

    const exitPromise = new Promise<number | null>((resolveExit) => {
      child.once("exit", (code) => resolveExit(code));
    });

    const healthUrl = `http://localhost:${port}/healthz`;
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
          this.spawnedApiUrl = `http://localhost:${port}`;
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
      // Now and then it asks again which queues there are. A scenario can do without the answer.
      this.boss.on("error", console.error);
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

  runCompose(args: string[], env: Record<string, string> = {}, input?: string): Promise<string> {
    const composed = [...composeArgs(this.composeProject), ...args];
    return runDocker(composed, { ...stack, ...env }, undefined, input);
  }

  /** Replaces the worker container, and puts the normal one back after the scenario. */
  async recreateWorker(env: Record<string, string>): Promise<void> {
    await this.runCompose(["up", "-d", "--no-deps", "--wait", "worker"], env);
    this.cleanups.push(async () => {
      await this.runCompose(["up", "-d", "--no-deps", "--wait", "worker"]);
    });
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

  // --- Instances of their own ---

  /** Moves the scenario to a database of its own, dropped afterwards. */
  async useOwnDatabase(options: { empty?: boolean } = {}): Promise<void> {
    await this.cleanupResources();
    const url = await createDatabase(options);
    this.databaseUrl = url;
    this.cleanups.push(async () => {
      await this.stopApiProcess();
      await this.cleanupResources();
      await dropDatabase(url);
    });
  }

  /**
   * Starts an API of this source tree with other settings and points the scenario at it. The
   * dashboard of the Compose stack is served in front of it on one origin, as nginx does.
   */
  async startInstance(env: Record<string, string | undefined> = {}): Promise<void> {
    await this.closeDashboardProxy();
    const proxy = createHttpServer((req, res) => {
      const isApi = /^\/(v1(\/|$)|healthz$|readyz$)/.test(req.url ?? "");
      const base = isApi ? this.spawnedApiUrl : stack.OPEN_VOD_DASHBOARD_URL;
      // A page may still ask while the scenario is being cleaned up.
      if (!base) return void res.writeHead(502).end();
      const target = new URL(req.url ?? "/", base);
      const forwarded = httpRequest(
        target,
        { method: req.method, headers: req.headers },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        },
      );
      forwarded.on("error", () => res.writeHead(502).end());
      req.pipe(forwarded);
    });
    await new Promise<void>((done) => proxy.listen(0, done));
    this.dashboardProxy = proxy;
    this.dashboardUrl = `http://localhost:${(proxy.address() as AddressInfo).port}`;

    const port = await reserveEphemeralPort();
    const outcome = await this.startApiProcess(
      {
        PUBLIC_API_URL: `http://localhost:${port}`,
        PUBLIC_DASHBOARD_URL: this.dashboardUrl,
        ...this.apiEnvOverrides,
        ...env,
      },
      undefined,
      port,
    );
    if (outcome.exited) {
      throw new Error(`The API did not start: ${outcome.stderr || outcome.stdout}`);
    }
    this.apiUrl = this.spawnedApiUrl!;
  }

  /** Starts a worker of this source tree that works for the database of this scenario. */
  startWorkerProcess(env: Record<string, string | undefined>): void {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--conditions=development", "src/index.ts"],
      {
        cwd: resolve(repoRoot, "apps/worker"),
        env: { ...process.env, ...this.buildApiEnv(env), NODE_OPTIONS: "" },
        stdio: ["ignore", "ignore", "inherit"],
      },
    );
    const ended = new Promise((done) => child.once("exit", done));
    // The database of the scenario is dropped afterwards, so nothing has to end in good order.
    this.cleanups.push(async () => {
      child.kill("SIGKILL");
      await ended;
    });
  }

  private dashboardProxy?: HttpServer | undefined;

  async closeDashboardProxy(): Promise<void> {
    const proxy = this.dashboardProxy;
    this.dashboardProxy = undefined;
    proxy?.closeAllConnections();
    await new Promise<void>((done) => (proxy ? proxy.close(() => done()) : done()));
  }

  // --- Libraries and videos ---

  /** A library of its own for every scenario, so scenarios never see each other's videos. */
  async createLibrary(name = "Training"): Promise<TestLibrary> {
    const pool = this.getPool();
    const row = await createLibrary(pool, { name, slug: `bdd-${uuidv7()}`, masterKey });
    const { key } = await createApiKey(pool, { libraryId: row.id, name: "bdd", scope: "full" });
    this.library = { row, key };
    this.libraries.set(name, this.library);
    return this.library;
  }

  /** The steps after this work in the library with this name, which is made on first use. */
  async useLibrary(name: string): Promise<TestLibrary> {
    const library = this.libraries.get(name);
    if (!library) return this.createLibrary(name);
    this.library = library;
    return library;
  }

  async requireLibrary(): Promise<TestLibrary> {
    return this.library ?? (await this.createLibrary());
  }

  get client(): OpenVodClient {
    return new OpenVodClient({
      baseUrl: this.apiUrl,
      apiKey: this.library.key,
      fetch: checkedFetch(),
    });
  }

  videoId(name: string): string {
    const id = this.videos.get(name);
    if (!id) throw new Error(`The scenario has no video "${name}"`);
    return id;
  }

  getVideo(name: string): Promise<Video> {
    return this.client.videos.get(this.videoId(name));
  }

  /** Runs a request that may fail, and keeps what came back for the Then steps. */
  async attempt<T>(request: () => Promise<T>): Promise<T | undefined> {
    this.result = undefined;
    this.lastError = undefined;
    try {
      const result = await request();
      this.result = result;
      return result;
    } catch (error) {
      if (!(error instanceof OpenVodError)) throw error;
      this.lastError = error;
      return undefined;
    }
  }

  signToken(
    videoId: string,
    options: { viewer?: string; watermark?: string | null; expiresIn?: number; secret?: string } = {},
  ): string {
    const secret = unwrapEmbedSecrets(this.library.row, masterKey).at(-1)!;
    return signEmbedToken({
      claims: {
        vid: videoId,
        sub: options.viewer ?? "u-42",
        ...(options.watermark === null ? {} : { wm: options.watermark ?? "u42@example.com" }),
        exp: Math.floor(Date.now() / 1000) + (options.expiresIn ?? 3600),
      },
      kid: secret.kid,
      secret: options.secret ?? secret.secret,
    });
  }

  /** Directly in the database: only owners may change this, and an API key is not an owner. */
  async allowOrigins(...origins: string[]): Promise<void> {
    await this.getPool().query("UPDATE libraries SET allowed_origins = $2 WHERE id = $1", [
      this.library.row.id,
      origins,
    ]);
  }

  // --- Command line ---

  /** Runs the CLI of this source tree. */
  async runCli(
    args: string[],
    options: { env?: Record<string, string>; input?: string; stopWhen?: (output: string) => boolean } = {},
  ): Promise<CliResult> {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--conditions=development", "src/index.ts", ...args],
      {
        cwd: resolve(repoRoot, "cli"),
        env: { ...process.env, ...this.buildApiEnv(), NODE_OPTIONS: "", ...options.env },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      if (options.stopWhen?.(stdout)) child.kill("SIGINT");
    });
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.stdin.end(options.input ?? "");
    const code = await new Promise<number | null>((done, reject) => {
      child.once("error", reject);
      child.once("close", done);
    });
    this.cliResult = { code, stdout, stderr };
    return this.cliResult;
  }

  // --- Browser ---

  /** Set by the hooks, which own the browser. */
  newBrowserContext!: () => Promise<BrowserContext>;

  async openPage(): Promise<Page> {
    if (this.page) return this.page;
    this.context ??= await this.newBrowserContext();
    this.page = await this.context.newPage();
    this.page.on("pageerror", (error) => this.pageErrors.push(error.message));
    this.page.on("requestfailed", (request) => {
      const reason = request.failure()?.errorText ?? "";
      if (!reason.includes("ERR_ABORTED")) this.failedRequests.push(`${reason} ${request.url()}`);
    });
    return this.page;
  }

  get player(): FrameLocator {
    if (!this.page) throw new Error("No page is open");
    return this.page.frameLocator("#player-frame");
  }

  /** Waits until the condition holds for the video element inside the embedded player. */
  async waitForPlayback(
    what: string,
    check: (state: PlaybackState) => boolean,
    timeoutMs = 20_000,
  ): Promise<PlaybackState> {
    let last: PlaybackState | undefined;
    try {
      return await waitFor(
        what,
        async () => {
          last = await this.playbackState();
          return check(last) && last;
        },
        { timeoutMs, everyMs: 100 },
      );
    } catch (error) {
      throw new Error(`${(error as Error).message}; last state: ${JSON.stringify(last)}`);
    }
  }

  playbackState(): Promise<PlaybackState> {
    return this.player.locator("video").evaluate(readPlaybackState);
  }
}

export interface PlaybackState {
  time: number;
  paused: boolean;
  ended: boolean;
  rate: number;
  width: number;
}

/** Runs inside the player. */
export function readPlaybackState(): PlaybackState {
  const video = document.querySelector("video")!;
  return {
    time: video.currentTime,
    paused: video.paused,
    ended: video.ended,
    rate: video.playbackRate,
    width: video.videoWidth,
  };
}

setWorldConstructor(OpenVodWorld);
