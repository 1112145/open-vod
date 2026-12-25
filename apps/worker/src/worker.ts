import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import {
  type AppEnv,
  createCdnClientFromEnv,
  createCdnPurge,
  MAINTENANCE_CRON,
  MAINTENANCE_QUEUE,
  type ObjectStorage,
  prepareQueues,
  type QueueConfig,
  stagingBasePrefix,
  uuidv7,
  type VideoVersionRow,
  WORKER_QUEUES,
} from "@open-vod/core";
import type { Pool } from "pg";
import { type JobResult, type JobWithMetadata, PgBoss } from "pg-boss";
import { extractErrorInfo } from "./errors.js";
import { handleChunkJob } from "./handlers/chunk.js";
import type { HandlerContext, JobHandler, QueueHandlerMap } from "./handlers/context.js";
import { handleDeadLetterJob } from "./handlers/dead-letter.js";
import { handleFetchJob } from "./handlers/fetch.js";
import { handleImageJob } from "./handlers/image.js";
import { handlePackageJob } from "./handlers/package.js";
import { handleProbeJob } from "./handlers/probe.js";
import { handleSpriteJob } from "./handlers/sprite.js";
import { handleTranscodeJob } from "./handlers/transcode.js";
import { handleWebhookJob } from "./handlers/webhook.js";
import { runMaintenance } from "./maintenance.js";
import { JobRepository } from "./repository.js";
import type { ObjectStore } from "./storage.js";
import { removeStaleWorkDirs } from "./workdir.js";

/** How long running jobs may finish after a stop signal. The rest is retried by another worker. */
const STOP_TIMEOUT_MS = 20_000;

/** They mostly wait, so one slow receiver should not hold up the others. */
const WEBHOOK_CONCURRENCY = 8;

export interface WorkerRuntimeOptions {
  env: AppEnv;
  pool: Pool;
  storage: ObjectStorage;
  store: ObjectStore;
  boss?: PgBoss;
  workerId?: string;
  handlers?: QueueHandlerMap;
}

export interface WorkerRuntime {
  boss: PgBoss;
  repo: JobRepository;
  workerId: string;
  /** For how long no job has been running here. */
  idleSeconds(): number;
  start(): Promise<void>;
  stop(): Promise<void>;
}

const DEFAULT_HANDLERS: Record<QueueConfig["name"], JobHandler> = {
  fetch: handleFetchJob,
  probe: handleProbeJob,
  transcode: handleTranscodeJob,
  chunk: handleChunkJob,
  package: handlePackageJob,
  image: handleImageJob,
  sprite: handleSpriteJob,
  webhook: handleWebhookJob,
};

function parsePayloadIds(data: Record<string, unknown>, fallbackId: string): {
  jobId: string;
  videoId?: string;
  version: number;
} {
  const jobId = typeof data.jobId === "string" ? data.jobId : fallbackId;
  const videoId = typeof data.videoId === "string" ? data.videoId : undefined;
  const version = typeof data.version === "number" ? data.version : 1;
  return {
    jobId,
    ...(videoId !== undefined ? { videoId } : {}),
    version,
  };
}

/** A finished job can be delivered again when a worker stops before it could say so. */
function isAlreadyDone(queue: QueueConfig, version: VideoVersionRow): boolean {
  if (queue.name === "fetch") return version.source_url === null;
  if (queue.name === "chunk") return version.clean_renditions.length > 0;
  if (queue.name === "image") return version.poster_jpeg_key !== null;
  if (queue.name === "sprite") return version.previews_key !== null;
  return version.status === "ready";
}

export async function executeJobAttempt(
  queue: QueueConfig,
  job: JobWithMetadata<Record<string, unknown>>,
  handler: JobHandler,
  ctx: HandlerContext,
): Promise<JobResult> {
  const payload = job.data ?? {};
  const { jobId, videoId, version } = parsePayloadIds(payload, job.id);
  const attemptId = uuidv7();
  const attemptNumber = job.retryCount + 1;
  const maxAttempts = job.retryLimit + 1;
  const trackProcessing = Boolean(videoId) && queue.name !== "webhook";
  const stagingPrefix =
    trackProcessing && videoId && queue.name !== "probe"
      ? stagingBasePrefix(queue.name, videoId, version)
      : undefined;

  if (trackProcessing && videoId) {
    const target = await ctx.repo.findVersion({ videoId, version });
    if (!target || isAlreadyDone(queue, target)) {
      await ctx.repo.recordSkipped(jobId);
      return {
        id: job.id,
        status: "completed",
        output: { skipped: target ? "already_done" : "video_deleted" },
      };
    }
    await ctx.repo.recordAttemptStart({
      attemptId,
      jobId,
      pgBossJobId: job.id,
      videoId,
      version,
      queue: queue.name,
      workerId: ctx.workerId,
      attemptNumber,
      maxAttempts,
      priority: job.priority,
      startAfter: job.startAfter,
      stagingPrefix,
    });
  }

  try {
    const output = await handler(job, { attemptId, attemptNumber }, ctx);
    if (trackProcessing) {
      await ctx.repo.recordAttemptSuccess({ attemptId, jobId });
    }
    return {
      id: job.id,
      status: "completed",
      output: output ?? { ok: true },
    };
  } catch (error) {
    const info = extractErrorInfo(error);
    const willRetry = info.retryable && job.retryCount < job.retryLimit;
    if (trackProcessing) {
      await ctx.repo.recordAttemptFailure({
        attemptId,
        jobId,
        willRetry,
        errorCode: info.code,
        errorMessage: info.message,
      });
    }
    return {
      id: job.id,
      status: info.retryable ? "failed" : "deadletter",
      output: {
        errorCode: info.code,
        message: info.message,
      },
    };
  }
}

/** Creates the pg-boss worker runtime, registers queues/DLQs, and wires graceful stop. */
export function createWorkerRuntime(options: WorkerRuntimeOptions): WorkerRuntime {
  const { env, pool, storage, store } = options;
  const workerId =
    options.workerId ?? `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const boss =
    options.boss ??
    new PgBoss({
      connectionString: env.DATABASE_URL,
      useListenNotify: true,
      persistWarnings: true,
    });
  const repo = new JobRepository(pool, boss);

  const handlers: Record<QueueConfig["name"], JobHandler> = {
    ...DEFAULT_HANDLERS,
    ...options.handlers,
  };

  boss.on("error", (error: Error) => {
    console.error("pg-boss error:", error);
  });

  boss.on("warning", (warning) => {
    const dataRecord =
      typeof warning.data === "object" && warning.data !== null
        ? (warning.data as Record<string, unknown>)
        : {};
    const queue = typeof dataRecord.name === "string" ? dataRecord.name : undefined;
    const warningType =
      typeof dataRecord.type === "string" ? dataRecord.type : "pg_boss_warning";
    console.warn(`pg-boss warning (${warningType}): ${warning.message}`, warning.data);
    void repo
      .recordQueueWarning({
        warningType,
        queue,
        message: warning.message,
        data: warning.data,
      })
      .catch((err: unknown) => {
        console.error("Failed to persist pg-boss warning:", err);
      });
  });

  const ctx: HandlerContext = {
    env,
    pool,
    repo,
    storage,
    store,
    workerId,
  };

  let running = 0;
  let lastWorkAt = Date.now();
  /** Keeps count of the work, so that a worker knows when it has been idle. */
  const track = async <T>(work: () => Promise<T>): Promise<T> => {
    running += 1;
    try {
      return await work();
    } finally {
      running -= 1;
      lastWorkAt = Date.now();
    }
  };

  return {
    boss,
    repo,
    workerId,
    idleSeconds: () => (running > 0 ? 0 : (Date.now() - lastWorkAt) / 1000),
    async start(): Promise<void> {
      await removeStaleWorkDirs();
      await boss.start();
      await prepareQueues(boss);

      const polling = {
        pollingIntervalSeconds: env.WORKER_POLL_INTERVAL_SECONDS,
        notifyPollingIntervalSeconds: env.WORKER_POLL_INTERVAL_SECONDS,
      };
      for (const queue of WORKER_QUEUES) {
        const handler = handlers[queue.name];
        const workOpts = {
          includeMetadata: true,
          perJobResults: true,
          localConcurrency: queue.name === "webhook" ? WEBHOOK_CONCURRENCY : env.WORKER_CONCURRENCY,
          ...polling,
        } as const;
        await boss.work(
          queue.name,
          workOpts,
          (jobs: JobWithMetadata<Record<string, unknown>>[]) =>
            track(async () => {
              const results: JobResult[] = [];
              for (const job of jobs) {
                results.push(await executeJobAttempt(queue, job, handler, ctx));
              }
              return results;
            }),
        );

        const dlqOpts = {
          includeMetadata: true,
          localConcurrency: 1,
          ...polling,
        } as const;
        await boss.work(
          queue.deadLetter,
          dlqOpts,
          (jobs: JobWithMetadata<Record<string, unknown>>[]) =>
            track(async () => {
              for (const job of jobs) {
                await handleDeadLetterJob(queue.name, job, ctx);
              }
            }),
        );
      }

      const cdn = createCdnClientFromEnv(env);
      const purgeCdn = createCdnPurge(env);
      await boss.work(MAINTENANCE_QUEUE, polling, () =>
        track(() => runMaintenance({ env, pool, boss, storage, cdn, purgeCdn })),
      );
      await boss.schedule(MAINTENANCE_QUEUE, MAINTENANCE_CRON);
    },
    async stop(): Promise<void> {
      await boss.stop({ graceful: true, timeout: STOP_TIMEOUT_MS });
    },
  };
}
