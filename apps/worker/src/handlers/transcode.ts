import { join } from "node:path";
import {
  JOB_PRIORITIES,
  type RenditionInput,
  renditionsTargetPrefix,
  stagingBasePrefix,
  TranscodeJobDataSchema,
} from "@open-vod/core";
import { type ProbeResult, probeMediaFile, transcodeMediaToRenditions } from "../ffmpeg.js";
import { runWithStagingPrefix, StagedOutputSession } from "../storage.js";
import { withWorkDir } from "../workdir.js";
import type { JobHandler } from "./context.js";

/** Encodes the source into clean renditions, which stay in the private bucket. */
export const handleTranscodeJob: JobHandler = async (job, attempt, ctx) => {
  const data = TranscodeJobDataSchema.parse(job.data);
  const version = await ctx.repo.requireVersion(data);

  // Encoding is the expensive stage: a retry after it finished only has to queue the next one.
  let renditions: RenditionInput[] = version.clean_renditions;
  let durationSeconds = data.durationSeconds ?? version.duration_seconds ?? undefined;

  if (renditions.length === 0) {
    const targetPrefix = renditionsTargetPrefix(data.videoId, data.version);
    renditions = await withWorkDir("transcode", async (workDir) => {
      const sourcePath = join(workDir, "source");
      await ctx.store.downloadFile({
        bucket: ctx.env.S3_BUCKET_PRIVATE,
        key: data.sourceKey,
        filePath: sourcePath,
      });

      let probe: ProbeResult;
      const { width, height, fps, hasAudio } = data;
      if (
        width !== undefined &&
        height !== undefined &&
        fps !== undefined &&
        hasAudio !== undefined &&
        durationSeconds !== undefined
      ) {
        probe = { width, height, fps, hasAudio, durationSeconds };
      } else {
        probe = await probeMediaFile(sourcePath, job.signal);
        durationSeconds = probe.durationSeconds;
      }
      await ctx.repo.recordProbe(data, probe);

      const session = new StagedOutputSession(
        ctx.store,
        ctx.env.S3_BUCKET_PRIVATE,
        stagingBasePrefix("transcode", data.videoId, data.version),
        attempt.attemptId,
        targetPrefix,
      );
      const { result } = await runWithStagingPrefix(session, async (staging) => {
        const encoded = await transcodeMediaToRenditions({
          sourcePath,
          outputDir: join(workDir, "renditions"),
          probe,
          chosenRenditions: await ctx.repo.findChosenRenditions(version.library_id),
          preset: ctx.env.TRANSCODE_PRESET,
          signal: job.signal,
          onProgress: (percent) => ctx.repo.updateJobProgress(data, "transcode", percent),
        });
        const uploaded: RenditionInput[] = [];
        for (const { filePath, ...rendition } of encoded) {
          const key = await staging.uploadFile(`${rendition.name}.mp4`, filePath, {
            contentType: "video/mp4",
          });
          uploaded.push({ ...rendition, key });
        }
        return uploaded;
      });
      return result;
    });
    await ctx.repo.recordCleanRenditions(data, targetPrefix, renditions);
  }

  if (data.chainPackage) {
    await ctx.repo.enqueuePackaging(ctx.boss, {
      videoId: data.videoId,
      version: data.version,
      renditions,
      durationSeconds,
      priority: data.priority ?? job.priority ?? JOB_PRIORITIES.normal,
    });
  }
  return { renditions };
};
