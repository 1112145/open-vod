import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  JOB_PRIORITIES,
  TranscodeJobDataSchema,
  deriveExpireInSeconds,
  renditionsTargetPrefix,
  stagingBasePrefix,
  uuidv7,
} from "@open-vod/core";
import { probeMediaFile, transcodeMediaToRenditions } from "../ffmpeg.js";
import { StagedOutputSession, runWithStagingPrefix } from "../storage.js";
import type { JobHandler } from "./context.js";

export const handleTranscodeJob: JobHandler = async (job, attempt, ctx) => {
  const data = TranscodeJobDataSchema.parse(job.data);
  const workDir = await mkdtemp(join(tmpdir(), "ovod-transcode-"));

  try {
    const sourcePath = join(workDir, "source");
    await ctx.store.downloadFile({
      bucket: ctx.env.S3_BUCKET_PRIVATE,
      key: data.sourceKey,
      filePath: sourcePath,
    });

    const probe =
      data.width !== undefined &&
      data.height !== undefined &&
      data.durationSeconds !== undefined &&
      data.fps !== undefined &&
      data.hasAudio !== undefined
        ? {
            width: data.width,
            height: data.height,
            durationSeconds: data.durationSeconds,
            fps: data.fps,
            hasAudio: data.hasAudio,
          }
        : await probeMediaFile(sourcePath);

    await ctx.repo.markVideoProbed({
      videoId: data.videoId,
      version: data.version,
      durationSeconds: probe.durationSeconds,
      width: probe.width,
      height: probe.height,
      fps: probe.fps,
      hasAudio: probe.hasAudio,
    });

    const outDir = join(workDir, "renditions");
    const session = new StagedOutputSession(
      ctx.store,
      ctx.env.S3_BUCKET_PRIVATE,
      stagingBasePrefix("transcode", data.videoId, data.version),
      attempt.attemptId,
      renditionsTargetPrefix(data.videoId, data.version),
    );

    const { result: renditions } = await runWithStagingPrefix(session, async (staging) => {
      const encoded = await transcodeMediaToRenditions({
        sourcePath,
        outputDir: outDir,
        probe,
        signal: job.signal,
        onProgress: async (percent) => {
          await ctx.repo.updateJobProgress(data.jobId, data.videoId, data.version, percent);
        },
      });

      const results = [];
      for (const item of encoded) {
        const key = await staging.uploadFile(`${item.name}.mp4`, item.filePath, {
          contentType: "video/mp4",
        });
        results.push({
          name: item.name,
          key,
          width: item.width,
          height: item.height,
          frameRate: item.frameRate,
          hasAudio: item.hasAudio,
        });
      }
      return results;
    });

    if (data.chainPackage) {
      const nextJobId = uuidv7();
      await ctx.repo.enqueueProcessingJob(
        ctx.boss,
        "package",
        {
          jobId: nextJobId,
          videoId: data.videoId,
          version: data.version,
          renditions,
          durationSeconds: probe.durationSeconds,
          markVideoReady: true,
        },
        {
          priority: data.priority ?? job.priority ?? JOB_PRIORITIES.normal,
          durationSeconds: probe.durationSeconds,
          expireInSeconds: deriveExpireInSeconds(probe.durationSeconds),
        },
      );
    }

    return { renditions };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
