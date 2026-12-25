import { join } from "node:path";
import {
  JOB_PRIORITIES,
  mediaTargetPrefix,
  type RenditionInput,
  renditionsTargetPrefix,
  stagingBasePrefix,
  TranscodeJobDataSchema,
} from "@open-vod/core";
import {
  type ProbeResult,
  probeMediaFile,
  selectTranscodeLadder,
  transcodeMediaToRenditions,
} from "../ffmpeg.js";
import { runWithStagingPrefix, StagedOutputSession } from "../storage.js";
import { withWorkDir } from "../workdir.js";
import type { JobHandler } from "./context.js";
import { packageRendition } from "./package.js";

/** The share of the encoding progress that the early rendition gets. */
const EARLY_PROGRESS = 15;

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

      const ladder = selectTranscodeLadder(
        probe,
        await ctx.repo.findChosenRenditions(version.library_id),
      );
      const outputDir = join(workDir, "renditions");
      const encode = (targets: typeof ladder, [from, to]: readonly [number, number]) =>
        transcodeMediaToRenditions({
          sourcePath,
          outputDir,
          probe,
          ladder: targets,
          preset: ctx.env.TRANSCODE_PRESET,
          signal: job.signal,
          onProgress: (percent) =>
            ctx.repo.updateJobProgress(data, "transcode", from + ((to - from) * percent) / 100),
        });

      // The lowest rendition takes a fraction of the time, so a video nobody can watch yet gets it
      // first. A retry has published it already and makes them all in one go.
      const minSeconds = ctx.env.EARLY_PLAYBACK_MIN_SECONDS;
      const isEarly =
        minSeconds > 0 &&
        probe.durationSeconds >= minSeconds &&
        ladder.length > 1 &&
        version.renditions.length === 0 &&
        data.chainPackage &&
        !(await ctx.repo.isPlayable(data.videoId));
      const early = isEarly ? await encode(ladder.slice(0, 1), [0, EARLY_PROGRESS]) : [];
      for (const { filePath, ...rendition } of early) {
        const packaged = await packageRendition(ctx, {
          ref: data,
          version,
          rendition,
          inputPath: filePath,
          attemptId: attempt.attemptId,
          durationSeconds: probe.durationSeconds,
          signal: job.signal,
        });
        await ctx.repo.publishRenditions(data, {
          mediaPrefix: mediaTargetPrefix(data.videoId, data.version),
          renditions: [packaged],
          isComplete: false,
        });
      }

      const session = new StagedOutputSession(
        ctx.store,
        ctx.env.S3_BUCKET_PRIVATE,
        stagingBasePrefix("transcode", data.videoId, data.version),
        attempt.attemptId,
        targetPrefix,
      );
      const { result } = await runWithStagingPrefix(session, async (staging) => {
        const encoded = [
          ...early,
          ...(await encode(ladder.slice(early.length), [early.length ? EARLY_PROGRESS : 0, 100])),
        ];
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
    await ctx.repo.enqueuePackaging({
      videoId: data.videoId,
      version: data.version,
      renditions,
      durationSeconds,
      priority: data.priority ?? job.priority ?? JOB_PRIORITIES.normal,
    });
  }
  return { renditions };
};
