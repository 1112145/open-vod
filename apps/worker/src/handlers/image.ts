import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  IMMUTABLE_CACHE_CONTROL,
  ImageJobDataSchema,
  imagesTargetPrefix,
  stagingBasePrefix,
} from "@open-vod/core";
import { extractPosterFrames } from "../ffmpeg.js";
import { StagedOutputSession, runWithStagingPrefix } from "../storage.js";
import type { JobHandler } from "./context.js";

export const handleImageJob: JobHandler = async (job, attempt, ctx) => {
  const data = ImageJobDataSchema.parse(job.data);
  const workDir = await mkdtemp(join(tmpdir(), "ovod-image-"));

  try {
    const sourcePath = join(workDir, "source");
    await ctx.store.downloadFile({
      bucket: ctx.env.S3_BUCKET_PRIVATE,
      key: data.sourceKey,
      filePath: sourcePath,
    });

    const outDir = join(workDir, "images");
    const session = new StagedOutputSession(
      ctx.store,
      ctx.env.S3_BUCKET_MEDIA,
      stagingBasePrefix("image", data.videoId, data.version),
      attempt.attemptId,
      imagesTargetPrefix(data.videoId, data.version),
    );

    const { committedKeys } = await runWithStagingPrefix(session, async (staging) => {
      const { jpegPath, webpPath } = await extractPosterFrames({
        sourcePath,
        outputDir: outDir,
        durationSeconds: data.durationSeconds,
        signal: job.signal,
        onProgress: async (percent) => {
          await ctx.repo.updateJobProgress(data.jobId, data.videoId, data.version, percent);
        },
      });

      await staging.uploadFile("poster.jpg", jpegPath, {
        contentType: "image/jpeg",
        cacheControl: IMMUTABLE_CACHE_CONTROL,
      });
      await staging.uploadFile("poster.webp", webpPath, {
        contentType: "image/webp",
        cacheControl: IMMUTABLE_CACHE_CONTROL,
      });
    });

    return { committedKeys };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
