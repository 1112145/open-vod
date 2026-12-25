import {
  buildPreviewsVtt,
  IMMUTABLE_CACHE_CONTROL,
  layoutPreviews,
  previewSheetName,
  previewsTargetPrefix,
  SpriteJobDataSchema,
  stagingBasePrefix,
} from "@open-vod/core";
import { extractPreviewSheets } from "../ffmpeg.js";
import { runWithStagingPrefix, StagedOutputSession } from "../storage.js";
import { withWorkDir } from "../workdir.js";
import type { JobHandler } from "./context.js";

const INPUT_URL_TTL_SECONDS = 6 * 3600;

/** Makes the small pictures that the player shows above its seek bar. */
export const handleSpriteJob: JobHandler = async (job, attempt, ctx) => {
  const data = SpriteJobDataSchema.parse(job.data);
  const input = await ctx.storage.presignGetObject("private", data.sourceKey, {
    expiresInSeconds: INPUT_URL_TTL_SECONDS,
  });
  const targetPrefix = previewsTargetPrefix(data.videoId, data.version);
  const session = new StagedOutputSession(
    ctx.store,
    ctx.env.S3_BUCKET_MEDIA,
    stagingBasePrefix("sprite", data.videoId, data.version),
    attempt.attemptId,
    targetPrefix,
  );
  const layout = layoutPreviews(data);

  await withWorkDir("sprite", (workDir) =>
    runWithStagingPrefix(session, async (staging) => {
      const sheets = await extractPreviewSheets({
        input,
        outputDir: workDir,
        layout,
        signal: job.signal,
      });
      for (const [index, path] of sheets.entries()) {
        await staging.uploadFile(previewSheetName(index), path, {
          contentType: "image/jpeg",
          cacheControl: IMMUTABLE_CACHE_CONTROL,
        });
      }
      await staging.putObject("previews.vtt", buildPreviewsVtt(layout, data.durationSeconds), {
        contentType: "text/vtt",
        cacheControl: IMMUTABLE_CACHE_CONTROL,
      });
    }),
  );
  await ctx.repo.recordPreviews(data, `${targetPrefix}previews.vtt`);
  return { frames: layout.tiles, sheets: layout.sheets };
};
