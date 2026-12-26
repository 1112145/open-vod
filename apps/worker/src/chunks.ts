import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Encoder, videoEncoderArgs } from "./encoder.js";
import { ProcessingError } from "./errors.js";
import {
  AUDIO_FILTER,
  audioEncoderArgs,
  type EncodedRenditionFile,
  type ProbeResult,
  readStartTime,
  readVideoPackets,
  runFfmpegWithProgress,
  scaleFilters,
  selectFrameRate,
  toEncodedFiles,
  type TranscodeTarget,
} from "./ffmpeg.js";

/** Frames are counted on the time line of the renditions, which starts at 0. */
export interface EncodingChunk {
  startFrame: number;
  /** The first frame of the next chunk, or null in the last one, which goes on to the end. */
  endFrame: number | null;
  /** Where to start reading, so that the picture shown at `startFrame` is among the first. */
  seekSeconds: number;
}

/** Everything a worker needs to encode any part of a source the same way as the others. */
export interface EncodingPlan {
  /** Renditions that one worker makes in one go, before the others. */
  first: TranscodeTarget[];
  /** Renditions that are encoded in chunks. */
  chunked: TranscodeTarget[];
  probe: ProbeResult;
  encoder: Encoder;
  /** The timestamp in the source that becomes 0. */
  sourceStart: number;
  chunks: EncodingChunk[];
}

/** Keyframes come every 2 seconds, and a chunk has to start with one. */
const KEYFRAME_SECONDS = 2;

/** The first frame at or after a time. */
const frameAt = (seconds: number, frameRate: number): number =>
  Math.max(0, Math.ceil(seconds * frameRate - 1e-6));

/** Cuts the time line at keyframes. The last chunk is at most half as long again as the others. */
export function splitTimeline(
  durationSeconds: number,
  chunkSeconds: number,
  frameRate: number,
): Pick<EncodingChunk, "startFrame" | "endFrame">[] {
  const length = Math.max(1, Math.round(chunkSeconds / KEYFRAME_SECONDS)) * KEYFRAME_SECONDS;
  const count = Math.max(1, Math.round(durationSeconds / length));
  return Array.from({ length: count }, (_, index) => ({
    startFrame: frameAt(index * length, frameRate),
    endFrame: index === count - 1 ? null : frameAt((index + 1) * length, frameRate),
  }));
}

/**
 * Finds a place to start reading from which the picture shown at `seconds` is decoded. Screen
 * recordings keep one picture for a long time, and seeking into such a gap can end up behind it.
 */
async function findSeekPoint(
  source: { path: string; start: number },
  seconds: number,
  signal?: AbortSignal,
): Promise<number> {
  for (let margin = 1; margin < seconds; margin *= 4) {
    const to = source.start + seconds;
    const packets = await readVideoPackets(source.path, to - margin, to, signal);
    if (packets.some(({ time, isKeyframe }) => isKeyframe && time <= to)) return seconds - margin;
  }
  return 0;
}

/** Plans the chunks of a source, or returns null when it is too short to split. */
export async function planChunks(params: {
  sourcePath: string;
  probe: ProbeResult;
  chunkSeconds: number;
  signal?: AbortSignal | undefined;
}): Promise<Pick<EncodingPlan, "sourceStart" | "chunks"> | null> {
  const { sourcePath, probe, chunkSeconds, signal } = params;
  if (chunkSeconds <= 0 || probe.durationSeconds < chunkSeconds * 1.5) return null;

  // The sound can go on after the picture ends, and a chunk needs a picture.
  const sourceStart = await readStartTime(sourcePath, signal);
  const source = { path: sourcePath, start: sourceStart };
  const tail = await findSeekPoint(source, probe.durationSeconds, signal);
  let pictureEnd = 0;
  for (const { time } of await readVideoPackets(sourcePath, sourceStart + tail, null, signal)) {
    pictureEnd = Math.max(pictureEnd, time - sourceStart);
  }
  const frameRate = selectFrameRate(probe.fps).value;
  const parts = splitTimeline(pictureEnd, chunkSeconds, frameRate);
  if (parts.length < 2) return null;

  const chunks: EncodingChunk[] = [];
  for (const part of parts) {
    const seekSeconds = await findSeekPoint(source, part.startFrame / frameRate, signal);
    chunks.push({ ...part, seekSeconds });
  }
  return { sourceStart, chunks };
}

/**
 * Builds the command that encodes one chunk, without sound. Its frames are exactly those that
 * encoding the whole source gives for this part, whatever the frame rate of the source.
 */
export function buildChunkCommand(params: {
  input: string;
  outputDir: string;
  plan: EncodingPlan;
  index: number;
}): string[] {
  const { input, outputDir, plan, index } = params;
  const { startFrame, endFrame, seekSeconds } = plan.chunks[index]!;
  const frameRate = selectFrameRate(plan.probe.fps);
  const startSeconds = startFrame / frameRate.value;
  // With 29.97 frames per second no frame falls exactly on the keyframe times.
  const keyframeTime =
    Math.floor((startSeconds + 1e-6) / KEYFRAME_SECONDS) * KEYFRAME_SECONDS;

  const filters = [
    `setpts=PTS-${plan.sourceStart.toFixed(6)}/TB`,
    `fps=${frameRate.expression}:start_time=${startSeconds.toFixed(6)}`,
    // A picture that stays until the next chunk is repeated until then.
    ...(endFrame === null ? [] : ["tpad=stop=-1:stop_mode=clone"]),
    `trim=start_pts=${startFrame}${endFrame === null ? "" : `:end_pts=${endFrame}`}`,
    `setpts=PTS-${startFrame}`,
  ].join(",");
  return [
    "-hide_banner",
    "-nostdin",
    "-y",
    ...(seekSeconds > 0 ? ["-noaccurate_seek", "-ss", seekSeconds.toFixed(6)] : []),
    // Otherwise FFmpeg moves the time line, by more when it does not read the sound as well.
    "-copyts",
    "-i",
    input,
    "-filter_complex",
    `[0:v:0]${filters},${scaleFilters(plan.chunked)}`,
    ...plan.chunked.flatMap((target, output) => [
      "-map",
      `[v${output}]`,
      "-map_metadata",
      "-1",
      "-map_chapters",
      "-1",
      ...videoEncoderArgs(plan.encoder, target, {
        frameRate: frameRate.value,
        startSeconds: startSeconds - keyframeTime,
      }),
      join(outputDir, `${target.name}.mp4`),
    ]),
  ];
}

export async function encodeChunk(
  params: Parameters<typeof buildChunkCommand>[0] & {
    signal?: AbortSignal | undefined;
    onProgress?: ((percent: number) => void | Promise<void>) | undefined;
  },
): Promise<void> {
  const { input, outputDir, plan, index, signal, onProgress } = params;
  await mkdir(outputDir, { recursive: true });
  const { startFrame, endFrame } = plan.chunks[index]!;
  const { fps, durationSeconds } = plan.probe;
  const frameRate = selectFrameRate(fps).value;
  try {
    await runFfmpegWithProgress(buildChunkCommand(params), {
      durationSeconds:
        (endFrame === null ? durationSeconds : endFrame / frameRate) - startFrame / frameRate,
      signal,
      onProgress: onProgress ? (update) => onProgress(update.percent) : undefined,
    });
  } catch (error) {
    if (!(error instanceof ProcessingError)) throw error;
    // The input may be a signed address, which must not end up in logs or error messages.
    const message = error.message.replaceAll(input, "the source");
    throw new ProcessingError(error.code, message, error.retryable);
  }
}

/** Encodes the sound in one piece: cutting it would leave a click at every join. */
export async function encodeAudio(params: {
  sourcePath: string;
  outputPath: string;
  /** Which sound track of the source, counted from 0. */
  track?: number;
  /** Makes the sound exactly this long, for a track that is played next to the video. */
  durationSeconds?: number;
  signal?: AbortSignal | undefined;
}): Promise<void> {
  const { sourcePath, outputPath, track = 0, durationSeconds, signal } = params;
  // Players wait when one of the two ends before the other, so silence fills the rest.
  const length =
    durationSeconds === undefined
      ? []
      : ["-af", `${AUDIO_FILTER},apad`, "-t", durationSeconds.toFixed(6)];
  await runFfmpegWithProgress(
    [
      ...["-hide_banner", "-nostdin", "-y", "-i", sourcePath, "-map", `0:a:${track}`],
      ...["-map_metadata", "-1", "-map_chapters", "-1", ...audioEncoderArgs, ...length, outputPath],
    ],
    { signal },
  );
}

/** Puts the chunks of every rendition together again, without encoding anything. */
export async function joinChunks(params: {
  plan: EncodingPlan;
  /** Holds one folder per chunk, named after its index. */
  chunksDir: string;
  outputDir: string;
  audioPath: string | null;
  signal?: AbortSignal | undefined;
}): Promise<EncodedRenditionFile[]> {
  const { plan, chunksDir, outputDir, audioPath, signal } = params;
  await mkdir(outputDir, { recursive: true });
  const frameRate = selectFrameRate(plan.probe.fps).value;
  const outputs = toEncodedFiles(plan.chunked, plan.probe, outputDir);
  for (const { name, filePath } of outputs) {
    const list = join(chunksDir, `${name}.txt`);
    const lines = plan.chunks.flatMap(({ startFrame, endFrame }, index) => [
      `file '${index}/${name}.mp4'`,
      // The exact length, because the one in the file is rounded.
      ...(endFrame === null
        ? []
        : [`duration ${((endFrame - startFrame) / frameRate).toFixed(6)}`]),
    ]);
    await writeFile(list, `${lines.join("\n")}\n`);
    await runFfmpegWithProgress(
      [
        ...["-hide_banner", "-nostdin", "-y", "-f", "concat", "-i", list],
        ...(audioPath ? ["-i", audioPath, "-map", "0:v:0", "-map", "1:a:0"] : []),
        ...["-c", "copy", "-movflags", "+faststart", filePath],
      ],
      { signal },
    );
  }
  return outputs;
}
