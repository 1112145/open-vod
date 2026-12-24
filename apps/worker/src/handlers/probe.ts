import { JOB_PRIORITIES, ProbeJobDataSchema, uuidv7 } from "@open-vod/core";
import { ProcessingError } from "../errors.js";
import { probeMediaFile } from "../ffmpeg.js";
import type { JobHandler } from "./context.js";

const SOURCE_URL_TTL_SECONDS = 6 * 3600;

/** Reads the headers of the source and refuses files that cannot become a video. */
export const handleProbeJob: JobHandler = async (job, _attempt, ctx) => {
  const data = ProbeJobDataSchema.parse(job.data);
  // Over a signed URL, so a source of many gigabytes does not have to be downloaded to look at it.
  const sourceUrl = await ctx.storage.presignGetObject("private", data.sourceKey, {
    expiresInSeconds: SOURCE_URL_TTL_SECONDS,
  });
  const probe = await probeMediaFile(sourceUrl, job.signal);

  const maxDuration = data.maxDurationSeconds ?? ctx.env.MAX_VIDEO_DURATION_SECONDS;
  if (probe.durationSeconds > maxDuration) {
    throw new ProcessingError(
      "too_long",
      `This video is ${Math.round(probe.durationSeconds)} seconds long. The limit is ${maxDuration} seconds`,
      false,
    );
  }
  await ctx.repo.recordProbe(data, probe);
  await ctx.repo.updateJobProgress(data, "probe", 100);

  if (data.chainTranscode) {
    const priority = data.priority ?? job.priority ?? JOB_PRIORITIES.normal;
    await ctx.repo.enqueueProcessingJob(
      ctx.boss,
      "transcode",
      {
        jobId: uuidv7(),
        videoId: data.videoId,
        version: data.version,
        sourceKey: data.sourceKey,
        ...probe,
        chainPackage: data.chainPackage,
        priority,
      },
      { priority },
    );
  }
  return { ...probe };
};
