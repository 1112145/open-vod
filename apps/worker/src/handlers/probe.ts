import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  JOB_PRIORITIES,
  ProbeJobDataSchema,
  deriveExpireInSeconds,
  uuidv7,
} from "@open-vod/core";
import { ProcessingError } from "../errors.js";
import { probeMediaFile } from "../ffmpeg.js";
import type { JobHandler } from "./context.js";

export const handleProbeJob: JobHandler = async (job, _attempt, ctx) => {
  const data = ProbeJobDataSchema.parse(job.data);
  const workDir = await mkdtemp(join(tmpdir(), "ovod-probe-"));

  try {
    const sourcePath = join(workDir, "source");
    await ctx.store.downloadFile({
      bucket: ctx.env.S3_BUCKET_PRIVATE,
      key: data.sourceKey,
      filePath: sourcePath,
    });

    const probed = await probeMediaFile(sourcePath);
    const maxDuration = data.maxDurationSeconds ?? ctx.env.MAX_VIDEO_DURATION_SECONDS;
    if (probed.durationSeconds > maxDuration) {
      throw new ProcessingError(
        "too_long",
        `Video duration ${probed.durationSeconds}s exceeds maximum ${maxDuration}s`,
        false,
      );
    }

    await ctx.repo.markVideoProbed({
      videoId: data.videoId,
      version: data.version,
      durationSeconds: probed.durationSeconds,
      width: probed.width,
      height: probed.height,
      fps: probed.fps,
      hasAudio: probed.hasAudio,
    });

    await ctx.repo.updateJobProgress(data.jobId, data.videoId, data.version, 100);

    if (data.chainTranscode) {
      const nextJobId = uuidv7();
      await ctx.repo.enqueueProcessingJob(
        ctx.boss,
        "transcode",
        {
          jobId: nextJobId,
          videoId: data.videoId,
          version: data.version,
          sourceKey: data.sourceKey,
          durationSeconds: probed.durationSeconds,
          width: probed.width,
          height: probed.height,
          fps: probed.fps,
          hasAudio: probed.hasAudio,
          chainPackage: data.chainPackage,
          priority: data.priority,
        },
        {
          priority: data.priority ?? job.priority ?? JOB_PRIORITIES.normal,
          durationSeconds: probed.durationSeconds,
          expireInSeconds: deriveExpireInSeconds(probed.durationSeconds),
        },
      );
    }

    return {
      width: probed.width,
      height: probed.height,
      fps: probed.fps,
      durationSeconds: probed.durationSeconds,
      hasAudio: probed.hasAudio,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
