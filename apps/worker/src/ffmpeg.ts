import { execFile, spawn } from "node:child_process";
import { createCipheriv } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  deriveSegmentIv,
  languageName,
  normalizeLanguage,
  PREVIEW_COLUMNS,
  PREVIEW_INTERVAL_SECONDS,
  PREVIEW_ROWS,
  type PreviewLayout,
  type RenditionName,
  type SourceAudio,
} from "@open-vod/core";
import { DEFAULT_ENCODER, type Encoder, videoEncoderArgs } from "./encoder.js";
import { ProcessingError } from "./errors.js";

const execFileAsync = promisify(execFile);

export interface FfmpegProgressUpdate {
  percent: number;
  outTimeSeconds: number;
  progress: "continue" | "end";
  fps?: number;
  speed?: string;
}

function parseOutTimeString(raw: string): number | undefined {
  const match = /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(raw.trim());
  if (!match) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return undefined;
  }
  return hours * 3600 + minutes * 60 + seconds;
}

/** Stateful line-buffered parser for `ffmpeg -progress pipe:1` output. */
export class FfmpegProgressParser {
  private buffer = "";
  private current: Record<string, string> = {};

  constructor(private readonly durationSeconds?: number) {}

  push(chunk: string | Uint8Array): FfmpegProgressUpdate[] {
    const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    this.buffer += text;
    const updates: FfmpegProgressUpdate[] = [];

    let newlineIdx = this.buffer.indexOf("\n");
    while (newlineIdx !== -1) {
      const line = this.buffer.slice(0, newlineIdx).replace(/\r$/, "").trim();
      this.buffer = this.buffer.slice(newlineIdx + 1);

      if (line.length > 0) {
        const eqIdx = line.indexOf("=");
        if (eqIdx !== -1) {
          const key = line.slice(0, eqIdx).trim();
          const value = line.slice(eqIdx + 1).trim();
          this.current[key] = value;

          if (key === "progress" && (value === "continue" || value === "end")) {
            updates.push(this.emitBlock(value));
            this.current = {};
          }
        }
      }

      newlineIdx = this.buffer.indexOf("\n");
    }

    return updates;
  }

  private emitBlock(progressState: "continue" | "end"): FfmpegProgressUpdate {
    let outTimeSeconds = 0;
    const rawUs = this.current.out_time_us;
    if (rawUs !== undefined && rawUs !== "N/A") {
      const us = Number(rawUs);
      if (Number.isFinite(us) && us >= 0) {
        outTimeSeconds = us / 1_000_000;
      }
    } else if (this.current.out_time !== undefined && this.current.out_time !== "N/A") {
      outTimeSeconds = parseOutTimeString(this.current.out_time) ?? 0;
    }

    let percent: number;
    if (progressState === "end") {
      percent = 100;
    } else if (this.durationSeconds !== undefined && this.durationSeconds > 0) {
      percent = Math.max(0, Math.min(99, Math.round((outTimeSeconds / this.durationSeconds) * 100)));
    } else {
      percent = 0;
    }

    const fpsNum = this.current.fps !== undefined ? Number(this.current.fps) : undefined;
    return {
      percent,
      outTimeSeconds,
      progress: progressState,
      ...(fpsNum !== undefined && Number.isFinite(fpsNum) ? { fps: fpsNum } : {}),
      ...(this.current.speed !== undefined && this.current.speed !== "N/A"
        ? { speed: this.current.speed }
        : {}),
    };
  }
}

export interface RunFfmpegOptions {
  command?: string;
  injectProgressArgs?: boolean;
  durationSeconds?: number | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((update: FfmpegProgressUpdate) => void | Promise<void>) | undefined;
  throttleMs?: number;
}

/**
 * Spawns FFmpeg with `-progress pipe:1`, streams progress updates with throttling,
 * and tears down the child process cleanly if `signal` aborts.
 */
export async function runFfmpegWithProgress(
  args: readonly string[],
  options: RunFfmpegOptions = {},
): Promise<void> {
  const command = options.command ?? "ffmpeg";
  const throttleMs = options.throttleMs ?? 250;
  const parser = new FfmpegProgressParser(options.durationSeconds);

  const shouldInject = options.injectProgressArgs ?? true;
  const hasProgressFlag = args.includes("-progress");
  const finalArgs =
    !shouldInject || hasProgressFlag ? [...args] : ["-progress", "pipe:1", "-nostats", ...args];

  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, finalArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let lastEmitAt = 0;
    let lastPercent = -1;
    let progressChain = Promise.resolve();
    let settled = false;
    let forceKillTimer: NodeJS.Timeout | undefined;

    const cleanupSignal = () => {
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = undefined;
      }
      options.signal?.removeEventListener("abort", onAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      reject(err);
    };

    const onAbort = () => {
      child.kill("SIGTERM");
      forceKillTimer = setTimeout(() => {
        child.kill("SIGKILL");
      }, 2000);
      fail(new ProcessingError("job_aborted", "FFmpeg execution aborted", true));
    };

    if (options.signal?.aborted) {
      onAbort();
      return;
    }
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const queueProgress = (update: FfmpegProgressUpdate) => {
      if (!options.onProgress) return;
      const now = Date.now();
      const shouldEmit =
        update.progress === "end" ||
        (update.percent !== lastPercent && now - lastEmitAt >= throttleMs);
      if (!shouldEmit) return;

      lastPercent = update.percent;
      lastEmitAt = now;
      const cb = options.onProgress;
      progressChain = progressChain.then(() => cb(update)).catch(() => {});
    };

    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });

    child.stdout?.on("data", (chunk: Buffer | string) => {
      for (const update of parser.push(chunk)) {
        queueProgress(update);
      }
    });

    child.on("error", (err) => {
      fail(new ProcessingError("ffmpeg_spawn_error", err.message, true));
    });

    child.on("close", (code) => {
      if (settled) return;
      void progressChain.finally(() => {
        cleanupSignal();
        settled = true;
        if (code === 0) {
          resolve();
        } else {
          const tail = stderr.trim().split("\n").slice(-4).join(" | ");
          reject(
            new ProcessingError(
              "ffmpeg_failed",
              `ffmpeg exited with code ${code ?? "null"}${tail ? `: ${tail}` : ""}`,
              true,
            ),
          );
        }
      });
    });
  });
}

export interface ProbeResult {
  /** Size as it is shown: rotation and non-square pixels are already applied. */
  width: number;
  height: number;
  /** Average frame rate of the source, not capped. */
  fps: number;
  durationSeconds: number;
  hasAudio: boolean;
  /** What viewers can choose from. The first one is in every rendition. Empty without a choice. */
  audioTracks: SourceAudio[];
}

interface FfprobeStream {
  codec_type?: string;
  profile?: string;
  level?: number;
  width?: number;
  height?: number;
  sample_aspect_ratio?: string;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  disposition?: { attached_pic?: number };
  tags?: { rotate?: string; language?: string; title?: string };
  side_data_list?: Array<{ rotation?: number }>;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; start_time?: string };
}

/** Messages FFmpeg prints when the bytes are not a media file it understands. */
const NOT_MEDIA_RE =
  /Invalid data found when processing input|moov atom not found|could not find codec parameters|Unknown format/i;

function parseRatio(raw: string | undefined, separator: string): number | undefined {
  const [numerator, denominator] = (raw ?? "").split(separator).map(Number);
  if (!numerator || !denominator) return undefined;
  const value = numerator / denominator;
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function parsePositive(raw: string | undefined): number | undefined {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

async function runFfprobe(input: string, signal?: AbortSignal): Promise<FfprobeOutput> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", input],
      { maxBuffer: 16 * 1024 * 1024, ...(signal ? { signal } : {}) },
    ));
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? "").trim();
    // The input may be a presigned URL, which must not end up in logs or error messages.
    const reason = stderr.replaceAll(input, "the source").split("\n").at(-1) ?? "";
    if (NOT_MEDIA_RE.test(stderr)) {
      throw new ProcessingError("invalid_media", "This file is not a video we can read", false);
    }
    throw new ProcessingError("source_unavailable", `Could not read the source: ${reason}`, true);
  }
  try {
    return JSON.parse(stdout) as FfprobeOutput;
  } catch {
    throw new ProcessingError("invalid_media", "This file is not a video we can read", false);
  }
}

/** Reads the whole file once to find its length, for containers that do not state it. */
async function measureDuration(input: string, signal?: AbortSignal): Promise<number> {
  let last = 0;
  await runFfmpegWithProgress(
    ["-hide_banner", "-nostdin", "-i", input, "-map", "0:v:0", "-c", "copy", "-f", "null", "-"],
    {
      signal,
      throttleMs: 0,
      onProgress: (update) => {
        last = Math.max(last, update.outTimeSeconds);
      },
    },
  );
  return last;
}

/** Tags for "unknown", "several", "none" and "uncoded", which are no languages to choose. */
const NOT_A_LANGUAGE = new Set(["und", "mul", "zxx", "mis"]);
const MAX_AUDIO_TRACKS = 32;

/**
 * Picks the sound tracks that viewers can choose from. The first track always comes first. Of the
 * others only those with a language count: cameras and screen recorders also write tracks for each
 * microphone, which nobody meant to publish.
 */
export function selectAudioTracks(
  streams: readonly { tags?: { language?: string; title?: string } }[],
): SourceAudio[] {
  const tracks: SourceAudio[] = [];
  for (const [index, { tags }] of streams.entries()) {
    const tag = normalizeLanguage(tags?.language ?? "und");
    const language = tag && !NOT_A_LANGUAGE.has(tag.split("-")[0]!) ? tag : null;
    if (index > 0 && !language) continue;
    const name = language ? languageName(language) : "Original";
    // The second one in a language needs a title that says what it is, such as "Commentary".
    const title = tags?.title?.trim().slice(0, 100);
    const label = [name, title && `${name} (${title})`].find(
      (candidate) => candidate && tracks.every((track) => track.label !== candidate),
    );
    if (label) tracks.push({ index, language, label });
    if (tracks.length === MAX_AUDIO_TRACKS) break;
  }
  return tracks.length > 1 ? tracks : [];
}

/** Inspects a media file or URL with `ffprobe`. */
export async function probeMediaFile(input: string, signal?: AbortSignal): Promise<ProbeResult> {
  const { streams = [], format } = await runFfprobe(input, signal);

  // Cover art of an audio file is reported as a video stream with one picture.
  const video = streams.find(
    (stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1,
  );
  if (!video?.width || !video.height) {
    throw new ProcessingError("no_video_stream", "This file has no video in it", false);
  }

  const pixelAspect = parseRatio(video.sample_aspect_ratio, ":") ?? 1;
  const displayWidth = Math.round(video.width * pixelAspect);
  const rotation =
    Math.abs(
      Number(
        video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ??
          video.tags?.rotate ??
          0,
      ),
    ) % 180;
  const [width, height] =
    rotation === 90 ? [video.height, displayWidth] : [displayWidth, video.height];

  const durationSeconds =
    parsePositive(format?.duration) ??
    parsePositive(video.duration) ??
    (await measureDuration(input, signal));

  return {
    width,
    height,
    fps:
      parseRatio(video.avg_frame_rate, "/") ?? parseRatio(video.r_frame_rate, "/") ?? 30,
    durationSeconds,
    hasAudio: streams.some((stream) => stream.codec_type === "audio"),
    audioTracks: selectAudioTracks(streams.filter((stream) => stream.codec_type === "audio")),
  };
}

/** The timestamp at which a file starts. Some formats, such as MPEG-TS, do not start at 0. */
export async function readStartTime(input: string, signal?: AbortSignal): Promise<number> {
  return Number((await runFfprobe(input, signal)).format?.start_time) || 0;
}

/**
 * How far packaging moves the time line of a clean rendition. FFmpeg starts it at 0, and pictures
 * that refer to later ones, and the start of AAC, are stored before that.
 */
export async function readPackagingOffset(input: string, signal?: AbortSignal): Promise<number> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      ...["-v", "error", "-show_entries", "packet=dts_time", "-read_intervals", "%+1"],
      ...["-of", "csv=p=0", input],
    ],
    { maxBuffer: 16 * 1024 * 1024, ...(signal ? { signal } : {}) },
  );
  const times = stdout.split("\n").map(Number.parseFloat).filter(Number.isFinite);
  return Math.max(0, -Math.min(0, ...times));
}

/** Lists the video packets that are read when one seeks to `from`, up to `to` or the end. */
export async function readVideoPackets(
  sourcePath: string,
  from: number,
  to: number | null,
  signal?: AbortSignal,
): Promise<{ time: number; isKeyframe: boolean }[]> {
  // FFmpeg 8 finds nothing when the interval has no end.
  const end = to ?? from + 1_000_000;
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      ...["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,flags"],
      ...["-read_intervals", `${from.toFixed(6)}%${end.toFixed(6)}`],
      ...["-of", "csv=p=0", sourcePath],
    ],
    { maxBuffer: 64 * 1024 * 1024, ...(signal ? { signal } : {}) },
  );
  return stdout
    .split("\n")
    .map((line) => ({ time: Number.parseFloat(line), isKeyframe: line.includes(",K") }))
    .filter(({ time }) => Number.isFinite(time));
}

const MAX_FRAME_RATE = 60;

const STANDARD_FRAME_RATES: readonly { value: number; expression: string }[] = [
  { value: 24_000 / 1001, expression: "24000/1001" },
  { value: 24, expression: "24" },
  { value: 25, expression: "25" },
  { value: 30_000 / 1001, expression: "30000/1001" },
  { value: 30, expression: "30" },
  { value: 48, expression: "48" },
  { value: 50, expression: "50" },
  { value: 60_000 / 1001, expression: "60000/1001" },
  { value: 60, expression: "60" },
];

/**
 * Picks the constant frame rate of every rendition. Phones and screen recorders write a variable
 * rate, which would put keyframes at uneven times, so odd rates go up to the next standard one.
 */
export function selectFrameRate(sourceFps: number): { value: number; expression: string } {
  const fps = Math.min(sourceFps, MAX_FRAME_RATE);
  const exact = STANDARD_FRAME_RATES.find((rate) => Math.abs(rate.value - fps) / fps < 0.0005);
  if (exact) return exact;
  if (fps < 20) {
    // Slides and screen recordings: extra frames would only cost time.
    const value = Math.max(1, Math.ceil(fps - 0.01));
    return { value, expression: String(value) };
  }
  return (
    STANDARD_FRAME_RATES.find((rate) => Number.isInteger(rate.value) && rate.value >= fps - 0.1) ??
    STANDARD_FRAME_RATES.at(-1)!
  );
}

interface LadderRung {
  name: RenditionName;
  /** Longest and shortest side of the box the picture must fit in, whatever its orientation. */
  longSide: number;
  shortSide: number;
  maxrateKbps: number;
}

export const DEFAULT_LADDER: readonly LadderRung[] = [
  { name: "360p", longSide: 640, shortSide: 360, maxrateKbps: 800 },
  { name: "480p", longSide: 854, shortSide: 480, maxrateKbps: 1400 },
  { name: "720p", longSide: 1280, shortSide: 720, maxrateKbps: 2800 },
  { name: "1080p", longSide: 1920, shortSide: 1080, maxrateKbps: 5000 },
];

/** A source this much larger than the rung below it gets a rendition at its own size. */
const SOURCE_RUNG_MIN_GAIN = 1.1;

export interface TranscodeTarget {
  name: string;
  width: number;
  height: number;
  maxrateKbps: number;
  bufsizeKbps: number;
}

const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2);

/**
 * Chooses the renditions of a source: every rung it fills, never larger than the source. `chosen`
 * limits the rungs to those a library wants.
 */
export function selectTranscodeLadder(
  source: Pick<ProbeResult, "width" | "height">,
  chosen: readonly RenditionName[] | null = null,
): TranscodeTarget[] {
  const ladder = DEFAULT_LADDER.filter((rung) => !chosen || chosen.includes(rung.name));
  const long = Math.max(source.width, source.height);
  const short = Math.min(source.width, source.height);
  const isPortrait = source.height > source.width;

  const target = (name: string, scale: number, maxrateKbps: number): TranscodeTarget => {
    const scaledLong = even(long * scale);
    const scaledShort = even(short * scale);
    return {
      name,
      width: isPortrait ? scaledShort : scaledLong,
      height: isPortrait ? scaledLong : scaledShort,
      maxrateKbps,
      bufsizeKbps: maxrateKbps * 2,
    };
  };
  const fitScale = (rung: LadderRung): number =>
    Math.min(rung.longSide / long, rung.shortSide / short);

  const targets = ladder
    .filter((rung) => fitScale(rung) <= 1)
    .map((rung) => target(rung.name, fitScale(rung), rung.maxrateKbps));
  const next = ladder[targets.length];
  const top = targets.at(-1);
  const topScale = top ? Math.max(top.width, top.height) / long : 0;
  if (next && topScale * SOURCE_RUNG_MIN_GAIN < 1) {
    // The source falls between two rungs: keep its own size, with a proportional bitrate.
    const pixelShare = (long * short) / (next.longSide * next.shortSide);
    const maxrateKbps = Math.max(300, Math.round((next.maxrateKbps * pixelShare) / 50) * 50);
    // Named after the 16:9 box it fills, like every rung. Its shortest side could give the name of
    // the rung below: a phone screen of 720x1600 is bigger than "720p", which is 576x1280 of it.
    targets.push(target(`${even(Math.max(short, (long * 9) / 16))}p`, 1, maxrateKbps));
  }
  return targets;
}

export interface EncodedRenditionFile {
  name: string;
  filePath: string;
  width: number;
  height: number;
  frameRate: number;
  hasAudio: boolean;
}

/** Decoded once, scaled for every target. The outputs are called [v0], [v1] and so on. */
export function scaleFilters(targets: readonly TranscodeTarget[]): string {
  const splits = targets.map((_, index) => `[s${index}]`).join("");
  const scales = targets.map(
    ({ width, height }, index) =>
      `[s${index}]scale=${width}:${height}:flags=bicubic,setsar=1[v${index}]`,
  );
  return `split=${targets.length}${splits};${scales.join(";")}`;
}

// Fills gaps in the sound, so it stays in step with the picture.
export const AUDIO_FILTER = "aresample=async=1:first_pts=0";
export const audioEncoderArgs: readonly string[] = [
  ...["-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "48000"],
  ...["-af", AUDIO_FILTER],
];

export function toEncodedFiles(
  targets: readonly TranscodeTarget[],
  probe: ProbeResult,
  outputDir: string,
): EncodedRenditionFile[] {
  return targets.map(({ name, width, height }) => ({
    name,
    filePath: join(outputDir, `${name}.mp4`),
    width,
    height,
    frameRate: selectFrameRate(probe.fps).value,
    hasAudio: probe.hasAudio,
  }));
}

export interface TranscodeParams {
  sourcePath: string;
  outputDir: string;
  probe: ProbeResult;
  /** The renditions to make. By default all that fit the source. */
  ladder?: readonly TranscodeTarget[] | undefined;
  encoder?: Encoder | undefined;
}

/** Builds one FFmpeg command that decodes once and encodes every rendition. */
export function buildTranscodeCommand(params: TranscodeParams): {
  args: string[];
  outputs: EncodedRenditionFile[];
} {
  const { sourcePath, outputDir, probe, encoder = DEFAULT_ENCODER } = params;
  const ladder = params.ladder ?? selectTranscodeLadder(probe);
  const frameRate = selectFrameRate(probe.fps);
  const outputs = toEncodedFiles(ladder, probe, outputDir);
  const args = [
    ...["-hide_banner", "-nostdin", "-y", "-i", sourcePath, "-filter_complex"],
    // From 0, even if the sound starts a moment before the picture.
    `[0:v:0]fps=${frameRate.expression}:start_time=0,${scaleFilters(ladder)}`,
    ...ladder.flatMap((target, index) => [
      ...["-map", `[v${index}]`, ...(probe.hasAudio ? ["-map", "0:a:0"] : [])],
      // Phones store where a video was taken; none of that belongs in the renditions.
      ...["-map_metadata", "-1", "-map_chapters", "-1"],
      ...videoEncoderArgs(encoder, target, { frameRate: frameRate.value }),
      ...(probe.hasAudio ? audioEncoderArgs : []),
      ...["-movflags", "+faststart", outputs[index]!.filePath],
    ]),
  ];
  return { args, outputs };
}

/** Transcodes a source into H.264/AAC MP4 renditions whose keyframes line up. */
export async function transcodeMediaToRenditions(
  params: TranscodeParams & {
    signal?: AbortSignal | undefined;
    onProgress?: ((percent: number) => void | Promise<void>) | undefined;
  },
): Promise<EncodedRenditionFile[]> {
  const { outputDir, probe, signal, onProgress } = params;
  await mkdir(outputDir, { recursive: true });
  const { args, outputs } = buildTranscodeCommand(params);
  await runFfmpegWithProgress(args, {
    durationSeconds: probe.durationSeconds,
    signal,
    onProgress: onProgress ? (update) => onProgress(update.percent) : undefined,
  });
  return outputs;
}

/** The RFC 6381 codec string of an H.264 stream, from its real profile and level. */
export function h264CodecString(profile: string | undefined, level: number | undefined): string {
  const profiles: Record<string, string> = {
    "Constrained Baseline": "42E0",
    Baseline: "4200",
    Main: "4D40",
    High: "6400",
  };
  const prefix = profiles[profile ?? ""] ?? "6400";
  return `avc1.${prefix}${(level && level > 0 ? level : 40).toString(16).toUpperCase().padStart(2, "0")}`;
}

export interface PackagedRenditionResult {
  name: string;
  width: number;
  height: number;
  frameRate: number;
  bandwidth: number;
  averageBandwidth: number;
  codecs: string;
  segments: number;
  playlistTemplate: string;
}

interface PlaylistSegment {
  filename: string;
  durationSeconds: number;
  extinf: string;
}

function parseMediaPlaylist(playlist: string): { header: string[]; segments: PlaylistSegment[] } {
  const header: string[] = [];
  const segments: PlaylistSegment[] = [];
  let extinf: string | undefined;
  for (const line of playlist.split(/\r?\n/)) {
    if (line.startsWith("#EXTINF:")) {
      extinf = line;
    } else if (line.startsWith("#EXT-X-ENDLIST") || line.trim() === "") {
      continue;
    } else if (line.startsWith("#")) {
      header.push(line);
    } else if (extinf !== undefined) {
      const durationSeconds = Number.parseFloat(extinf.slice("#EXTINF:".length));
      segments.push({ filename: line.trim(), durationSeconds, extinf });
      extinf = undefined;
    }
  }
  return { header, segments };
}

const SEGMENT_UPLOAD_CONCURRENCY = 6;

interface PackagingParams {
  inputPath: string;
  workDir: string;
  name: string;
  durationSeconds?: number | undefined;
  /** How many segments share a key. 0 uses one key for the whole video. */
  rotationSegments: number;
  /** Returns the keys for this many segments. Called once, before anything is encrypted. */
  loadContentKeys: (segmentCount: number) => Promise<Buffer[]>;
  onSegment: (filename: string, encryptedBytes: Buffer) => Promise<void>;
  signal?: AbortSignal | undefined;
  onProgress?: ((percent: number) => void | Promise<void>) | undefined;
}

/**
 * Cuts a clean file into 6-second MPEG-TS segments and encrypts each one with AES-128-CBC.
 * Segments are handed to `onSegment` one by one instead of being collected, so a video of
 * several hours does not have to fit in memory. The playlist template names each key by its
 * index only: the API turns it into a URL for every playback session.
 */
async function packageToHls(
  params: PackagingParams & {
    /** Moves the time line by exactly this much. By default FFmpeg makes it start at 0. */
    offsetSeconds?: number | undefined;
    /** Shorter segments do not count for the peak bitrate, unless all are. */
    minPeakSeconds?: number;
  },
): Promise<
  Pick<PackagedRenditionResult, "bandwidth" | "averageBandwidth" | "segments" | "playlistTemplate">
> {
  const { inputPath, workDir, name, rotationSegments, offsetSeconds, signal, onProgress } = params;
  await mkdir(workDir, { recursive: true });
  const rawPlaylist = join(workDir, "raw.m3u8");

  await runFfmpegWithProgress(
    [
      "-hide_banner",
      "-nostdin",
      "-y",
      "-i",
      inputPath,
      "-c",
      "copy",
      ...(offsetSeconds === undefined
        ? []
        : ["-avoid_negative_ts", "disabled", "-output_ts_offset", offsetSeconds.toFixed(6)]),
      "-f",
      "hls",
      "-hls_time",
      "6",
      "-hls_playlist_type",
      "vod",
      "-hls_segment_type",
      "mpegts",
      "-hls_segment_filename",
      join(workDir, "seg_%05d.ts"),
      rawPlaylist,
    ],
    {
      durationSeconds: params.durationSeconds,
      signal,
      // Cutting is the short part of the work; encrypting and uploading is the rest.
      onProgress: onProgress ? (update) => onProgress(update.percent * 0.2) : undefined,
    },
  );

  const { header, segments } = parseMediaPlaylist(await readFile(rawPlaylist, "utf8"));
  if (segments.length === 0) {
    throw new ProcessingError("package_no_segments", "FFmpeg produced no segments", true);
  }

  const contentKeys = await params.loadContentKeys(segments.length);
  const keyIndexOf = (segmentIndex: number): number =>
    rotationSegments > 0 ? Math.floor(segmentIndex / rotationSegments) : 0;
  const ivs = contentKeys.map((key, index) => deriveSegmentIv(key, name, index));

  const sizes = new Array<number>(segments.length).fill(0);
  let nextIndex = 0;
  let finished = 0;
  const encryptNext = async (): Promise<void> => {
    while (nextIndex < segments.length) {
      const index = nextIndex++;
      if (signal?.aborted) {
        throw new ProcessingError("job_aborted", "Packaging was stopped", true);
      }
      const segment = segments[index]!;
      const keyIndex = keyIndexOf(index);
      const plainPath = join(workDir, segment.filename);
      const cipher = createCipheriv("aes-128-cbc", contentKeys[keyIndex]!, ivs[keyIndex]!);
      const encrypted = Buffer.concat([cipher.update(await readFile(plainPath)), cipher.final()]);
      sizes[index] = encrypted.length;
      await params.onSegment(segment.filename, encrypted);
      await rm(plainPath, { force: true });
      finished += 1;
      await onProgress?.(20 + (finished / segments.length) * 80);
    }
  };
  await Promise.all(Array.from({ length: SEGMENT_UPLOAD_CONCURRENCY }, encryptNext));

  const lines = [...header];
  let totalBits = 0;
  let totalSeconds = 0;
  let peakBitrate = 0;
  const { minPeakSeconds = 0 } = params;
  const hasLongSegment = segments.some((segment) => segment.durationSeconds >= minPeakSeconds);
  for (const [index, segment] of segments.entries()) {
    const keyIndex = keyIndexOf(index);
    if (index === 0 || keyIndex !== keyIndexOf(index - 1)) {
      lines.push(
        `#EXT-X-KEY:METHOD=AES-128,URI="{{KEY_URI:${keyIndex}}}",IV=0x${ivs[keyIndex]!.toString("hex")}`,
      );
    }
    lines.push(segment.extinf, segment.filename);
    const bits = sizes[index]! * 8;
    totalBits += bits;
    totalSeconds += segment.durationSeconds;
    if (!hasLongSegment || segment.durationSeconds >= minPeakSeconds) {
      peakBitrate = Math.max(peakBitrate, bits / segment.durationSeconds);
    }
  }
  lines.push("#EXT-X-ENDLIST", "");

  return {
    bandwidth: Math.ceil(peakBitrate),
    averageBandwidth: Math.ceil(totalBits / totalSeconds),
    segments: segments.length,
    playlistTemplate: lines.join("\n"),
  };
}

/** Packages a clean rendition, with the sound that is in it. */
export async function packageRenditionToHls(
  params: PackagingParams & {
    width: number;
    height: number;
    frameRate: number;
    hasAudio: boolean;
  },
): Promise<PackagedRenditionResult> {
  const { inputPath, name, width, height, frameRate, signal } = params;
  const packaged = await packageToHls(params);

  const { streams = [] } = await runFfprobe(inputPath, signal);
  const video = streams.find((stream) => stream.codec_type === "video");
  const codecs = [h264CodecString(video?.profile, video?.level)];
  if (params.hasAudio) codecs.push("mp4a.40.2");
  return { name, width, height, frameRate, codecs: codecs.join(","), ...packaged };
}

/** Packages a sound track of its own, on the time line of the packaged renditions. */
export const packageAudioToHls = (
  params: PackagingParams & { offsetSeconds: number },
): ReturnType<typeof packageToHls> =>
  // Sound is cut anywhere, so the last segment can be a few milliseconds, which are mostly headers.
  packageToHls({ ...params, minPeakSeconds: 3 });

/** Where the poster comes from: far enough in to skip a black first frame or a title card. */
const POSTER_POSITION = 0.1;

/** Captures one frame at 10% of the duration as JPEG and WebP. */
export async function extractPosterFrames(params: {
  /** A local file or a URL; only the part around the frame is read. */
  input: string;
  outputDir: string;
  durationSeconds?: number | undefined;
  signal?: AbortSignal | undefined;
}): Promise<{ jpegPath: string; webpPath: string }> {
  const { input, outputDir, durationSeconds, signal } = params;
  await mkdir(outputDir, { recursive: true });
  const jpegPath = join(outputDir, "poster.jpg");
  const webpPath = join(outputDir, "poster.webp");
  await runFfmpegWithProgress(
    [
      "-hide_banner",
      "-nostdin",
      "-y",
      "-ss",
      ((durationSeconds ?? 0) * POSTER_POSITION).toFixed(3),
      "-i",
      input,
      "-map",
      "0:v:0",
      "-frames:v",
      "1",
      "-q:v",
      "3",
      jpegPath,
      "-map",
      "0:v:0",
      "-frames:v",
      "1",
      "-c:v",
      "libwebp",
      "-quality",
      "82",
      webpPath,
    ],
    { signal },
  );
  return { jpegPath, webpPath };
}

/** Captures one frame every 10 seconds and packs them into sheets. Returns the files in order. */
export async function extractPreviewSheets(params: {
  /** A local file or a URL. */
  input: string;
  outputDir: string;
  layout: PreviewLayout;
  signal?: AbortSignal | undefined;
}): Promise<string[]> {
  const { input, outputDir, layout, signal } = params;
  await mkdir(outputDir, { recursive: true });
  const filters = [
    // Every tile shows the last keyframe before its time. Rounding up makes that exact.
    `fps=1/${PREVIEW_INTERVAL_SECONDS}:start_time=0:round=up`,
    // Rounding can also give one frame too few or too many at the end.
    "tpad=stop_mode=clone:stop=2",
    `trim=end_frame=${layout.tiles}`,
    `scale=${layout.tileWidth}:${layout.tileHeight}:flags=area`,
    "setsar=1",
    `tile=${PREVIEW_COLUMNS}x${PREVIEW_ROWS}`,
  ];
  await runFfmpegWithProgress(
    [
      "-hide_banner",
      "-nostdin",
      "-y",
      // Renditions have a keyframe every two seconds; decoding only those is many times faster.
      "-skip_frame",
      "nokey",
      "-i",
      input,
      "-map",
      "0:v:0",
      "-vf",
      filters.join(","),
      "-fps_mode",
      "passthrough",
      "-q:v",
      "5",
      join(outputDir, "%03d.jpg"),
    ],
    { signal },
  );
  return Array.from({ length: layout.sheets }, (_, index) =>
    join(outputDir, `${String(index + 1).padStart(3, "0")}.jpg`),
  );
}
