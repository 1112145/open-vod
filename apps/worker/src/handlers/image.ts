import {
  IMMUTABLE_CACHE_CONTROL,
  ImageJobDataSchema,
  imagesTargetPrefix,
  stagingBasePrefix,
} from "@open-vod/core";
import { extractPosterFrames } from "../ffmpeg.js";
import { runWithStagingPrefix, StagedOutputSession } from "../storage.js";
import { withWorkDir } from "../workdir.js";
import type { JobHandler } from "./context.js";

const INPUT_URL_TTL_SECONDS = 3600;

/** Takes the poster of a version from its best clean rendition. */
export const handleImageJob: JobHandler = async (job, attempt, ctx) => {
  const data = ImageJobDataSchema.parse(job.data);
  // FFmpeg seeks inside the signed URL, so only a few seconds of the file are transferred.
  const input = await ctx.storage.presignGetObject("private", data.sourceKey, {
    expiresInSeconds: INPUT_URL_TTL_SECONDS,
  });
  const targetPrefix = imagesTargetPrefix(data.videoId, data.version);
  const session = new StagedOutputSession(
    ctx.store,
    ctx.env.S3_BUCKET_MEDIA,
    stagingBasePrefix("image", data.videoId, data.version),
    attempt.attemptId,
    targetPrefix,
  );

  const { committedKeys } = await withWorkDir("image", (workDir) =>
    runWithStagingPrefix(session, async (staging) => {
      const { jpegPath, webpPath } = await extractPosterFrames({
        input,
        outputDir: workDir,
        durationSeconds: data.durationSeconds,
        signal: job.signal,
      });
      await staging.uploadFile("poster.jpg", jpegPath, {
        contentType: "image/jpeg",
        cacheControl: IMMUTABLE_CACHE_CONTROL,
      });
      await staging.uploadFile("poster.webp", webpPath, {
        contentType: "image/webp",
        cacheControl: IMMUTABLE_CACHE_CONTROL,
      });
    }),
  );
  await ctx.repo.recordPoster(data, {
    webp: `${targetPrefix}poster.webp`,
    jpeg: `${targetPrefix}poster.jpg`,
  });
  return { committedKeys };
};
