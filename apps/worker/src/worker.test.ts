import {
  type AppEnv,
  JOB_PRIORITIES,
  type ObjectStorage,
  parseEnv,
  uuidv7,
  type VideoVersionRow,
} from "@open-vod/core";
import type { Pool } from "pg";
import type { JobWithMetadata, PgBoss } from "pg-boss";
import { describe, expect, it, vi } from "vitest";
import { ProcessingError } from "./errors.js";
import { handleDeadLetterJob } from "./handlers/dead-letter.js";
import { JobRepository } from "./repository.js";
import type { ObjectStore } from "./storage.js";
import { executeJobAttempt } from "./worker.js";
import { getQueueConfig } from "./queues.js";

const testEnv: AppEnv = parseEnv({
  DATABASE_URL: "postgres://openvod:openvod@127.0.0.1:5432/openvod",
  KEY_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  S3_ENDPOINT: "http://127.0.0.1:3900",
  S3_REGION: "garage",
  S3_ACCESS_KEY_ID: "GK000000000000000000000001",
  S3_SECRET_ACCESS_KEY: "0000000000000000000000000000000000000000000000000000000000000000",
  S3_BUCKET_PRIVATE: "open-vod-private",
  S3_BUCKET_MEDIA: "open-vod-media",
  S3_FORCE_PATH_STYLE: "true",
  CDN_BASE_URL: "http://127.0.0.1:3902",
});

function createFakeRepo(version: Partial<VideoVersionRow> | null = { status: "processing" }) {
  return {
    findVersion: vi.fn(async () => version),
    recordSkipped: vi.fn(async () => {}),
    recordAttemptStart: vi.fn(async () => {}),
    recordAttemptSuccess: vi.fn(async () => {}),
    recordAttemptFailure: vi.fn(async () => {}),
    markVideoFailed: vi.fn(async () => {}),
  } as unknown as JobRepository;
}

function createFakeStore() {
  return {
    deletePrefix: vi.fn(async () => 0),
  } as unknown as ObjectStore;
}

function createContext(repo: JobRepository, store = createFakeStore()) {
  const boss = { send: vi.fn(async () => uuidv7()) } as unknown as Pick<PgBoss, "send">;
  const storage = {} as ObjectStorage;
  return { env: testEnv, boss, repo, storage, store, workerId: "worker-1" };
}

function makeBossJob(overrides: Partial<JobWithMetadata<Record<string, unknown>>> = {}): JobWithMetadata<Record<string, unknown>> {
  return {
    id: uuidv7(),
    name: "transcode",
    data: { jobId: uuidv7(), videoId: uuidv7(), version: 1 },
    expireInSeconds: 300,
    heartbeatSeconds: null,
    retryCount: 0,
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: true,
    startAfter: new Date(),
    startedOn: new Date(),
    createdOn: new Date(),
    completedOn: null,
    keepUntil: new Date(),
    priority: JOB_PRIORITIES.normal,
    state: "active",
    policy: "exclusive",
    singletonKey: null,
    singletonOn: null,
    deleteAfterSeconds: 604800,
    heartbeatOn: null,
    blocked: false,
    blocking: false,
    pendingDependencies: 0,
    deadLetter: "transcode.dlq",
    output: {},
    sourceName: null,
    sourceId: null,
    sourceCreatedOn: null,
    sourceRetryCount: null,
    sourceOutput: null,
    sourceRootId: null,
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("worker retry, dead-letter, and enqueue behavior", () => {
  it("marks retryable failures with willRetry=true until the 3rd attempt and false on the 3rd attempt", async () => {
    const queue = getQueueConfig("transcode");
    const repo = createFakeRepo();
    const ctx = createContext(repo);

    const failingHandler = async () => {
      throw new Error("transient transcode failure");
    };

    const res1 = await executeJobAttempt(queue, makeBossJob({ retryCount: 0 }), failingHandler, ctx);
    expect(res1.status).toBe("failed");
    expect(repo.recordAttemptFailure).toHaveBeenLastCalledWith(
      expect.objectContaining({ willRetry: true }),
    );

    const res3 = await executeJobAttempt(queue, makeBossJob({ retryCount: 2 }), failingHandler, ctx);
    expect(res3.status).toBe("failed");
    expect(repo.recordAttemptFailure).toHaveBeenLastCalledWith(
      expect.objectContaining({ willRetry: false }),
    );
  });

  it("routes non-retryable ProcessingError straight to deadletter", async () => {
    const queue = getQueueConfig("probe");
    const repo = createFakeRepo();
    const ctx = createContext(repo);

    const res = await executeJobAttempt(
      queue,
      makeBossJob({ name: "probe", retryCount: 0 }),
      async () => {
        throw new ProcessingError("no_video_stream", "Audio only", false);
      },
      ctx,
    );

    expect(res.status).toBe("deadletter");
    expect(res.output).toEqual({ errorCode: "no_video_stream", message: "Audio only" });
  });

  it("dead-letter handler marks video failed, cleans temp prefixes, and queues video.failed webhook", async () => {
    const repo = createFakeRepo();
    const ctx = createContext(repo);
    const jobId = uuidv7();
    const videoId = uuidv7();

    await handleDeadLetterJob(
      "transcode",
      makeBossJob({
        name: "transcode.dlq",
        data: { jobId, videoId, version: 1 },
        sourceOutput: { errorCode: "ffmpeg_failed", message: "boom" },
      }),
      ctx,
    );

    expect(ctx.store.deletePrefix).toHaveBeenCalledWith({
      bucket: testEnv.S3_BUCKET_PRIVATE,
      prefix: `_tmp/transcode/${videoId}/v1/`,
    });
    expect(ctx.store.deletePrefix).toHaveBeenCalledWith({
      bucket: testEnv.S3_BUCKET_MEDIA,
      prefix: `_tmp/transcode/${videoId}/v1/`,
    });
    expect(repo.markVideoFailed).toHaveBeenCalledWith({
      jobId,
      videoId,
      version: 1,
      queue: "transcode",
      errorCode: "ffmpeg_failed",
      errorMessage: "boom",
    });
    expect(ctx.boss.send).toHaveBeenCalledWith(
      "webhook",
      expect.objectContaining({ videoId, event: "video.failed" }),
    );
  });

  it("does not run jobs of deleted videos or finished versions", async () => {
    const queue = getQueueConfig("package");
    for (const [version, reason] of [
      [null, "video_deleted"],
      [{ status: "ready" }, "already_done"],
    ] as const) {
      const repo = createFakeRepo(version);
      const handler = vi.fn(async () => {});
      const res = await executeJobAttempt(queue, makeBossJob(), handler, createContext(repo));
      expect(res).toMatchObject({ status: "completed", output: { skipped: reason } });
      expect(handler).not.toHaveBeenCalled();
      expect(repo.recordAttemptStart).not.toHaveBeenCalled();
      expect(repo.recordSkipped).toHaveBeenCalledOnce();
    }
  });

  it("enqueues processing jobs with singletonKey=videoId and duration-derived expiration", async () => {
    const client = { query: vi.fn(async () => ({ rows: [], rowCount: 0 })), release: vi.fn() };
    const pool = { connect: async () => client } as unknown as Pool;
    const repo = new JobRepository(pool);
    const boss = { send: vi.fn(async () => uuidv7()) } as unknown as Pick<PgBoss, "send">;
    const videoId = uuidv7();
    const jobId = uuidv7();

    await repo.enqueueProcessingJob(
      boss,
      "transcode",
      {
        jobId,
        videoId,
        version: 1,
        sourceKey: `sources/${videoId}/original.mp4`,
        durationSeconds: 120,
      },
      { priority: JOB_PRIORITIES.interactive },
    );

    expect(boss.send).toHaveBeenCalledWith(
      "transcode",
      expect.objectContaining({ jobId, videoId }),
      expect.objectContaining({
        singletonKey: videoId,
        priority: JOB_PRIORITIES.interactive,
        expireInSeconds: 780,
        retryLimit: 2,
        retryDelay: 30,
        retryBackoff: true,
        retryDelayMax: 600,
        deadLetter: "transcode.dlq",
      }),
    );
  });

  it("does not mutate video processing state when executing webhook jobs", async () => {
    const queue = getQueueConfig("webhook");
    const repo = createFakeRepo();
    const ctx = createContext(repo);

    const res = await executeJobAttempt(
      queue,
      makeBossJob({
        name: "webhook",
        data: { videoId: uuidv7(), event: "video.failed" },
      }),
      async () => ({ delivered: false }),
      ctx,
    );

    expect(res.status).toBe("completed");
    expect(repo.recordAttemptStart).not.toHaveBeenCalled();
    expect(repo.recordAttemptSuccess).not.toHaveBeenCalled();
  });
});
