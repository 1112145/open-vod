import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import {
  type AppEnv,
  type QueueConfig,
  WORKER_QUEUES,
  ensureProcessingTables,
  stagingBasePrefix,
  uuidv7,
} from "@open-vod/core";
import type { Pool } from "pg";
import { type JobResult, type JobWithMetadata, PgBoss } from "pg-boss";
import { extractErrorInfo } from "./errors.js";
import type { HandlerContext, JobHandler, QueueHandlerMap } from "./handlers/context.js";
import { handleDeadLetterJob } from "./handlers/dead-letter.js";
import { handleImageJob } from "./handlers/image.js";
import { handlePackageJob } from "./handlers/package.js";
import { handleProbeJob } from "./handlers/probe.js";
import { handleTranscodeJob } from "./handlers/transcode.js";
import { handleWebhookJob } from "./handlers/webhook.js";
import { JobRepository } from "./repository.js";
import type { ObjectStore } from "./storage.js";

export interface WorkerRuntimeOptions {
  env: AppEnv;
  pool: Pool;
  store: ObjectStore;
  boss?: PgBoss;
  workerId?: string;
  handlers?: QueueHandlerMap;
}

export interface WorkerRuntime {
  boss: PgBoss;
  repo: JobRepository;
  workerId: string;
  start(): Promise<void>;
  stop(): Promise<void>;
}

const DEFAULT_HANDLERS: Record<QueueConfig["name"], JobHandler> = {
  probe: handleProbeJob,
  transcode: handleTranscodeJob,
  package: handlePackageJob,
  image: handleImageJob,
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
  const { env, pool, store } = options;
  const workerId =
    options.workerId ?? `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const repo = new JobRepository(pool);
  const boss =
    options.boss ??
    new PgBoss({
      connectionString: env.DATABASE_URL,
      useListenNotify: true,
      persistWarnings: true,
    });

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
    boss,
    repo,
    store,
    workerId,
  };

  return {
    boss,
    repo,
    workerId,
    async start(): Promise<void> {
      await ensureProcessingTables(pool);
      await boss.start();

      for (const queue of WORKER_QUEUES) {
        await boss.createQueue(queue.deadLetter, { notify: true });
        await boss.createQueue(queue.name, {
          policy: queue.policy,
          deadLetter: queue.deadLetter,
          retryLimit: queue.retryLimit,
          retryDelay: queue.retryDelay,
          retryBackoff: queue.retryBackoff,
          retryDelayMax: queue.retryDelayMax,
          warningQueueSize: queue.warningQueueSize,
          notify: queue.notify,
        });
      }

      for (const queue of WORKER_QUEUES) {
        const handler = handlers[queue.name];
        const workOpts = {
          includeMetadata: true,
          perJobResults: true,
          localConcurrency: queue.name === "webhook" ? 2 : env.WORKER_CONCURRENCY,
          pollingIntervalSeconds: env.WORKER_POLL_INTERVAL_SECONDS,
          notifyPollingIntervalSeconds: env.WORKER_POLL_INTERVAL_SECONDS,
        } as const;
        await boss.work(
          queue.name,
          workOpts,
          async (jobs: JobWithMetadata<Record<string, unknown>>[]) => {
            const results: JobResult[] = [];
            for (const job of jobs) {
              results.push(await executeJobAttempt(queue, job, handler, ctx));
            }
            return results;
          },
        );

        const dlqOpts = {
          includeMetadata: true,
          localConcurrency: 1,
          pollingIntervalSeconds: env.WORKER_POLL_INTERVAL_SECONDS,
          notifyPollingIntervalSeconds: env.WORKER_POLL_INTERVAL_SECONDS,
        } as const;
        await boss.work(
          queue.deadLetter,
          dlqOpts,
          async (jobs: JobWithMetadata<Record<string, unknown>>[]) => {
            for (const job of jobs) {
              await handleDeadLetterJob(queue.name, job, ctx);
            }
          },
        );
      }
    },
    async stop(): Promise<void> {
      await boss.stop({ graceful: true, timeout: 10_000 });
    },
  };
}
