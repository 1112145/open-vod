import { type JobQueueName, JobQueueNameSchema, stagingBasePrefix } from "@open-vod/core";
import type { JobWithMetadata } from "pg-boss";
import type { HandlerContext } from "./context.js";

function extractDeadLetterError(output: unknown): {
  errorCode: string;
  errorMessage: string;
} {
  if (typeof output === "object" && output !== null) {
    const record = output as Record<string, unknown>;
    const inner =
      typeof record.value === "object" && record.value !== null
        ? (record.value as Record<string, unknown>)
        : record;

    const errorCode =
      typeof inner.errorCode === "string" && inner.errorCode.length > 0
        ? inner.errorCode
        : "processing_failed";
    const errorMessage =
      typeof inner.message === "string" && inner.message.length > 0
        ? inner.message
        : "Processing failed after maximum attempts";
    return { errorCode, errorMessage };
  }
  return {
    errorCode: "processing_failed",
    errorMessage: "Processing failed after maximum attempts",
  };
}

export async function handleDeadLetterJob(
  sourceQueue: JobQueueName,
  job: JobWithMetadata<Record<string, unknown>>,
  ctx: HandlerContext,
): Promise<void> {
  const data = job.data ?? {};
  const jobId = typeof data.jobId === "string" ? data.jobId : undefined;
  const videoId = typeof data.videoId === "string" ? data.videoId : undefined;
  const version = typeof data.version === "number" ? data.version : 1;

  const { errorCode, errorMessage } = extractDeadLetterError(job.sourceOutput);

  if (!videoId) {
    console.warn(`Dead-lettered ${sourceQueue} job ${job.id} has no videoId`);
    return;
  }

  const parsedQueue = JobQueueNameSchema.safeParse(sourceQueue);
  if (parsedQueue.success && parsedQueue.data !== "probe" && parsedQueue.data !== "webhook") {
    const prefix = stagingBasePrefix(parsedQueue.data, videoId, version);
    await Promise.all([
      ctx.store.deletePrefix({ bucket: ctx.env.S3_BUCKET_PRIVATE, prefix }).catch(() => 0),
      ctx.store.deletePrefix({ bucket: ctx.env.S3_BUCKET_MEDIA, prefix }).catch(() => 0),
    ]);
  }

  await ctx.repo.markVideoFailed({
    jobId,
    videoId,
    version,
    queue: sourceQueue,
    errorCode,
    errorMessage,
  });

  // A video without a poster still plays, so a failed image job is not a failed video.
  if (sourceQueue !== "webhook" && sourceQueue !== "image") {
    await ctx.boss
      .send("webhook", {
        videoId,
        event: "video.failed",
        payload: { videoId, version, queue: sourceQueue, errorCode, errorMessage },
      })
      .catch((err: unknown) => {
        console.error("Failed to enqueue video.failed webhook:", err);
      });
  }
}
