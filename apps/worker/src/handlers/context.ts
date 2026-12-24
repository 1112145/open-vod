import type { AppEnv, JobQueueName, JobSender, ObjectStorage } from "@open-vod/core";
import type { JobWithMetadata } from "pg-boss";
import type { JobRepository } from "../repository.js";
import type { ObjectStore } from "../storage.js";

export interface HandlerContext {
  env: AppEnv;
  boss: JobSender;
  repo: JobRepository;
  /** The shared storage driver, for signed URLs and multipart uploads. */
  storage: ObjectStorage;
  store: ObjectStore;
  workerId: string;
}

export interface AttemptContext {
  attemptId: string;
  attemptNumber: number;
}

export type JobHandler = (
  job: JobWithMetadata<Record<string, unknown>>,
  attempt: AttemptContext,
  ctx: HandlerContext,
) => Promise<Record<string, unknown> | void>;

export type QueueHandlerMap = Partial<Record<JobQueueName, JobHandler>>;
