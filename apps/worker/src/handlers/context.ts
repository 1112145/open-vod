import type { AppEnv, JobQueueName } from "@open-vod/core";
import type { JobWithMetadata, PgBoss } from "pg-boss";
import type { JobRepository } from "../repository.js";
import type { ObjectStore } from "../storage.js";

export interface HandlerContext {
  env: AppEnv;
  boss: Pick<PgBoss, "send">;
  repo: JobRepository;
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
