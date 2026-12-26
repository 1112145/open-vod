import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  type AudioInput,
  JOB_PRIORITIES,
  mediaTargetPrefix,
  type RenditionInput,
  renditionsTargetPrefix,
  stagingBasePrefix,
  type TranscodeJobData,
  TranscodeJobDataSchema,
  type VideoVersionRow,
} from "@open-vod/core";
import { encodeAudio, type EncodingPlan, joinChunks, planChunks } from "../chunks.js";
import { readEncoder } from "../encoder.js";
import { ProcessingError } from "../errors.js";
import {
  type EncodedRenditionFile,
  type ProbeResult,
  probeMediaFile,
  readPackagingOffset,
  selectTranscodeLadder,
  type TranscodeTarget,
  transcodeMediaToRenditions,
} from "../ffmpeg.js";
import { runWithStagingPrefix, StagedOutputSession } from "../storage.js";
import { withWorkDir } from "../workdir.js";
import { chunkKey, encodeNextChunk } from "./chunk.js";
import type { HandlerContext, JobHandler } from "./context.js";
import { packageRendition } from "./package.js";

/** The share of the encoding progress that the renditions made first get. */
const FIRST_PROGRESS = 15;
const CHUNK_POLL_MS = 1000;

interface Encoding {
  ctx: HandlerContext;
  data: TranscodeJobData;
  version: VideoVersionRow;
  sourcePath: string;
  outputDir: string;
  workDir: string;
  probe: ProbeResult;
  priority: number;
  signal: AbortSignal;
}

/** Encodes some renditions on this worker, which moves the progress from one number to another. */
function encodeWhole(
  { ctx, data, sourcePath, outputDir, probe, signal }: Encoding,
  ladder: TranscodeTarget[],
  [from, to]: readonly [number, number],
): Promise<EncodedRenditionFile[]> {
  return transcodeMediaToRenditions({
    sourcePath,
    outputDir,
    probe,
    ladder,
    encoder: readEncoder(ctx.env),
    signal,
    onProgress: (percent) =>
      ctx.repo.updateJobProgress(data, "transcode", from + ((to - from) * percent) / 100),
  });
}

/** Shares the chunks with the workers that are free, does its part, and joins the result. */
async function encodeInChunks(
  encoding: Encoding,
  plan: EncodingPlan,
  from: number,
): Promise<EncodedRenditionFile[]> {
  const { ctx, data, version, sourcePath, outputDir, workDir, probe, signal } = encoding;
  const audioPath = probe.hasAudio ? join(workDir, "audio.m4a") : null;
  if (audioPath) await encodeAudio({ sourcePath, outputPath: audioPath, signal });

  const reportProgress = async (): Promise<boolean> => {
    const { chunks, done, percent } = await ctx.repo.readChunkProgress(version.id);
    if (chunks !== plan.chunks.length) {
      throw new ProcessingError("encoding_restarted", "Encoding was started again elsewhere");
    }
    await ctx.repo.updateJobProgress(data, "transcode", from + ((100 - from) * percent) / 100);
    return done === chunks;
  };
  while (!(await reportProgress())) {
    const didEncode = await encodeNextChunk(ctx, {
      version,
      plan,
      input: sourcePath,
      signal,
      onProgress: async () => void (await reportProgress()),
    });
    // Others have the rest. Should one of them stop, then its chunk is free again after a while.
    if (!didEncode) await sleep(CHUNK_POLL_MS, undefined, { signal });
  }

  const chunksDir = join(workDir, "chunks");
  for (const index of plan.chunks.keys()) {
    await mkdir(join(chunksDir, String(index)), { recursive: true });
    for (const { name } of plan.chunked) {
      await ctx.store.downloadFile({
        bucket: ctx.env.S3_BUCKET_PRIVATE,
        key: chunkKey(version, index, name),
        filePath: join(chunksDir, String(index), `${name}.mp4`),
      });
    }
  }
  return joinChunks({ plan, chunksDir, outputDir, audioPath, signal });
}

/** Encodes every rendition of a source, in the order and on the workers that suit it best. */
async function encodeLadder(encoding: Encoding, attemptId: string): Promise<EncodedRenditionFile[]> {
  const { ctx, data, version, sourcePath, probe, priority, signal } = encoding;
  let plan = version.encoding_plan as EncodingPlan | null;
  if (plan && plan.encoder.transcoder !== ctx.env.TRANSCODER) {
    // Another kind of worker had this job before. What it encoded cannot be continued here.
    await ctx.repo.discardChunks(data);
    plan = null;
  }
  const ladder = plan
    ? [...plan.first, ...plan.chunked]
    : selectTranscodeLadder(probe, await ctx.repo.findChosenRenditions(version.library_id));

  // The lowest rendition takes a fraction of the time, so a video nobody can watch yet gets it
  // first. When this job is tried again, it may have been published already.
  const minSeconds = ctx.env.EARLY_PLAYBACK_MIN_SECONDS;
  const isEarly =
    minSeconds > 0 &&
    probe.durationSeconds >= minSeconds &&
    ladder.length > 1 &&
    version.renditions.length === 0 &&
    data.chainPackage &&
    !(await ctx.repo.isPlayable(data.videoId));
  const first = plan ? plan.first : ladder.slice(0, isEarly ? 1 : 0);
  const others = ladder.slice(first.length);

  if (!plan) {
    const chunkSeconds = ctx.env.ENCODING_CHUNK_SECONDS;
    const split = await planChunks({ sourcePath, probe, chunkSeconds, signal });
    if (split) {
      plan = { first, chunked: others, probe, encoder: readEncoder(ctx.env), ...split };
      await ctx.repo.startChunks(version, plan, { chunkSeconds, priority });
    }
  }

  const encoded: EncodedRenditionFile[] = [];
  if (first.length > 0) {
    encoded.push(...(await encodeWhole(encoding, first, [0, FIRST_PROGRESS])));
  }
  const [lowest] = encoded;
  if (isEarly && lowest) {
    const { filePath, ...rendition } = lowest;
    const packaged = await packageRendition(ctx, {
      ref: data,
      version,
      rendition,
      inputPath: filePath,
      attemptId,
      durationSeconds: probe.durationSeconds,
      signal,
    });
    await ctx.repo.publishRenditions(data, {
      mediaPrefix: mediaTargetPrefix(data.videoId, data.version),
      renditions: [packaged],
      isComplete: false,
    });
  }
  const from = first.length > 0 ? FIRST_PROGRESS : 0;
  encoded.push(
    ...(plan
      ? await encodeInChunks(encoding, plan, from)
      : await encodeWhole(encoding, others, [from, 100])),
  );
  return encoded;
}

/** Encodes the sound tracks that are not in the renditions. */
async function encodeOtherAudio(
  { sourcePath, workDir, probe, signal }: Encoding,
  [rendition]: EncodedRenditionFile[],
): Promise<(Omit<AudioInput, "key"> & { filePath: string | null })[]> {
  if (probe.audioTracks.length === 0) return [];
  const offsetSeconds = await readPackagingOffset(rendition!.filePath, signal);
  const encoded = [];
  for (const [position, { index, language, label }] of probe.audioTracks.entries()) {
    const name = `audio-${index}`;
    const filePath = position === 0 ? null : join(workDir, `${name}.m4a`);
    if (filePath) {
      const { durationSeconds } = probe;
      await encodeAudio({ sourcePath, outputPath: filePath, track: index, durationSeconds, signal });
    }
    encoded.push({ name, language, label, offsetSeconds, filePath });
  }
  return encoded;
}

/** Encodes the source into clean renditions, which stay in the private bucket. */
export const handleTranscodeJob: JobHandler = async (job, attempt, ctx) => {
  const data = TranscodeJobDataSchema.parse(job.data);
  const version = await ctx.repo.requireVersion(data);
  const priority = data.priority ?? job.priority ?? JOB_PRIORITIES.normal;

  // Encoding is the expensive stage: a retry after it finished only has to queue the next one.
  let renditions: RenditionInput[] = version.clean_renditions;
  let audioTracks: AudioInput[] = version.clean_audio_tracks;
  let durationSeconds = data.durationSeconds ?? version.duration_seconds ?? undefined;

  if (renditions.length === 0) {
    const targetPrefix = renditionsTargetPrefix(data.videoId, data.version);
    ({ renditions, audioTracks } = await withWorkDir("transcode", async (workDir) => {
      const sourcePath = join(workDir, "source");
      await ctx.store.downloadFile({
        bucket: ctx.env.S3_BUCKET_PRIVATE,
        key: data.sourceKey,
        filePath: sourcePath,
      });

      let probe: ProbeResult;
      const { width, height, fps, hasAudio } = data;
      // A job from before an upgrade does not say which sound tracks there are.
      const sourceAudio = hasAudio === false ? [] : data.audioTracks;
      if (
        width !== undefined &&
        height !== undefined &&
        fps !== undefined &&
        hasAudio !== undefined &&
        sourceAudio !== undefined &&
        durationSeconds !== undefined
      ) {
        probe = { width, height, fps, hasAudio, audioTracks: sourceAudio, durationSeconds };
      } else {
        probe = await probeMediaFile(sourcePath, job.signal);
        durationSeconds = probe.durationSeconds;
      }
      await ctx.repo.recordProbe(data, probe);

      const encoding: Encoding = {
        ctx,
        data,
        version,
        sourcePath,
        outputDir: join(workDir, "renditions"),
        workDir,
        probe,
        priority,
        signal: job.signal,
      };
      const encoded = await encodeLadder(encoding, attempt.attemptId);
      const encodedAudio = await encodeOtherAudio(encoding, encoded);

      const session = new StagedOutputSession(
        ctx.store,
        ctx.env.S3_BUCKET_PRIVATE,
        stagingBasePrefix("transcode", data.videoId, data.version),
        attempt.attemptId,
        targetPrefix,
      );
      const { result } = await runWithStagingPrefix(session, async (staging) => {
        const uploaded: RenditionInput[] = [];
        for (const { filePath, ...rendition } of encoded) {
          const key = await staging.uploadFile(`${rendition.name}.mp4`, filePath, {
            contentType: "video/mp4",
          });
          uploaded.push({ ...rendition, key });
        }
        const uploadedAudio: AudioInput[] = [];
        for (const { filePath, ...track } of encodedAudio) {
          const key = filePath
            ? await staging.uploadFile(`${track.name}.m4a`, filePath, { contentType: "audio/mp4" })
            : null;
          uploadedAudio.push({ ...track, key });
        }
        return { renditions: uploaded, audioTracks: uploadedAudio };
      });
      return result;
    }));
    await ctx.repo.recordCleanRenditions(data, targetPrefix, renditions, audioTracks);
  }

  if (data.chainPackage) {
    await ctx.repo.enqueuePackaging({
      videoId: data.videoId,
      version: data.version,
      renditions,
      audioTracks,
      durationSeconds,
      priority,
    });
  }
  return { renditions };
};
