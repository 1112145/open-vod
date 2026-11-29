import { execFile, spawn } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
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
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  hasAudio: boolean;
}

interface FfprobeStream {
  codec_type?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  tags?: { rotate?: string };
  side_data_list?: Array<{ rotation?: number }>;
}

/** Runs `ffprobe` on a local media file and returns normalized stream properties. */
export async function probeMediaFile(filePath: string): Promise<ProbeResult> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_streams",
      "-show_format",
      filePath,
    ]));
  } catch (error) {
    throw new ProcessingError(
      "invalid_media",
      `Failed to probe media file: ${error instanceof Error ? error.message : String(error)}`,
      false,
    );
  }

  let parsed: { streams?: FfprobeStream[]; format?: { duration?: string } };
  try {
    parsed = JSON.parse(stdout) as { streams?: FfprobeStream[]; format?: { duration?: string } };
  } catch {
    throw new ProcessingError("invalid_media", "ffprobe returned invalid JSON", false);
  }

  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === "video");
  if (!videoStream?.width || !videoStream.height) {
    throw new ProcessingError("no_video_stream", "Source file contains no video stream", false);
  }

  const rawRotation =
    videoStream.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ??
    videoStream.tags?.rotate ??
    0;
  const rotation = Math.abs(Number(rawRotation)) % 360;
  const [width, height] =
    rotation === 90 || rotation === 270
      ? [videoStream.height, videoStream.width]
      : [videoStream.width, videoStream.height];

  const rateExpr =
    videoStream.avg_frame_rate && videoStream.avg_frame_rate !== "0/0"
      ? videoStream.avg_frame_rate
      : (videoStream.r_frame_rate ?? "30/1");
  const [num = 30, den = 1] = rateExpr.split("/").map(Number);
  const fps = den > 0 ? num / den : num;
  const durationSeconds = Number(parsed.format?.duration ?? videoStream.duration ?? 0);

  return {
    width,
    height,
    fps: Number.isFinite(fps) && fps > 0 ? Math.min(fps, 60) : 30,
    durationSeconds: Number.isFinite(durationSeconds) && durationSeconds >= 0 ? durationSeconds : 0,
    hasAudio: streams.some((s) => s.codec_type === "audio"),
  };
}

interface LadderRung {
  name: string;
  shortSide: number;
  maxrate: string;
  bufsize: string;
}

const DEFAULT_LADDER: readonly LadderRung[] = [
  { name: "360p", shortSide: 360, maxrate: "800k", bufsize: "1600k" },
  { name: "480p", shortSide: 480, maxrate: "1400k", bufsize: "2800k" },
  { name: "720p", shortSide: 720, maxrate: "2800k", bufsize: "5600k" },
  { name: "1080p", shortSide: 1080, maxrate: "5000k", bufsize: "10000k" },
];

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

export interface EncodedRenditionFile {
  name: string;
  filePath: string;
  width: number;
  height: number;
  frameRate: number;
  hasAudio: boolean;
}

export function selectTranscodeLadder(probe: ProbeResult): Array<{
  name: string;
  width: number;
  height: number;
  maxrate: string;
  bufsize: string;
}> {
  const short = Math.min(probe.width, probe.height);
  const fitting = DEFAULT_LADDER.filter((rung) => rung.shortSide <= short);
  const selected =
    fitting.length > 0
      ? fitting
      : [{ name: `${even(short)}p`, shortSide: even(short), maxrate: "800k", bufsize: "1600k" }];

  return selected.map((rung) => {
    const scale = rung.shortSide / short;
    const width = probe.width >= probe.height ? even(probe.width * scale) : rung.shortSide;
    const height = probe.width >= probe.height ? rung.shortSide : even(probe.height * scale);
    return {
      name: rung.name,
      width,
      height,
      maxrate: rung.maxrate,
      bufsize: rung.bufsize,
    };
  });
}

/**
 * Transcodes a source video into aligned H.264/AAC MP4 renditions in one FFmpeg
 * pass while streaming progress via `-progress pipe:1`.
 */
export async function transcodeMediaToRenditions(params: {
  sourcePath: string;
  outputDir: string;
  probe: ProbeResult;
  signal?: AbortSignal | undefined;
  onProgress?: ((percent: number) => void | Promise<void>) | undefined;
}): Promise<EncodedRenditionFile[]> {
  const { sourcePath, outputDir, probe, signal, onProgress } = params;
  await mkdir(outputDir, { recursive: true });
  const ladder = selectTranscodeLadder(probe);
  const fps = Math.min(probe.fps, 60);
  const gop = Math.max(1, Math.round(fps * 2));

  const args: string[] = ["-hide_banner", "-nostdin", "-y", "-i", sourcePath];
  const outputs: EncodedRenditionFile[] = [];

  if (ladder.length === 1) {
    const rung = ladder[0]!;
    const outFile = join(outputDir, `${rung.name}.mp4`);
    const filters = [`scale=${rung.width}:${rung.height}`];
    if (probe.fps > 60) filters.push("fps=60");

    args.push(
      "-map",
      "0:v:0",
      ...(probe.hasAudio ? ["-map", "0:a:0"] : []),
      "-vf",
      filters.join(","),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-profile:v",
      "high",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "23",
      "-maxrate",
      rung.maxrate,
      "-bufsize",
      rung.bufsize,
      "-g",
      String(gop),
      "-keyint_min",
      String(gop),
      "-sc_threshold",
      "0",
      "-force_key_frames",
      "expr:gte(t,n_forced*2)",
      ...(probe.hasAudio ? ["-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "48000"] : []),
      "-movflags",
      "+faststart",
      outFile,
    );
    outputs.push({
      name: rung.name,
      filePath: outFile,
      width: rung.width,
      height: rung.height,
      frameRate: fps,
      hasAudio: probe.hasAudio,
    });
  } else {
    const preFilter = probe.fps > 60 ? "fps=60," : "";
    const splitOutputs = ladder.map((_, i) => `[v${i}]`).join("");
    const scaleFilters = ladder
      .map((rung, i) => `[v${i}]scale=${rung.width}:${rung.height}[out${i}]`)
      .join(";");
    args.push(
      "-filter_complex",
      `[0:v:0]${preFilter}split=${ladder.length}${splitOutputs};${scaleFilters}`,
    );

    for (const [i, rung] of ladder.entries()) {
      const outFile = join(outputDir, `${rung.name}.mp4`);
      args.push(
        "-map",
        `[out${i}]`,
        ...(probe.hasAudio ? ["-map", "0:a:0"] : []),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-profile:v",
        "high",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "23",
        "-maxrate",
        rung.maxrate,
        "-bufsize",
        rung.bufsize,
        "-g",
        String(gop),
        "-keyint_min",
        String(gop),
        "-sc_threshold",
        "0",
        "-force_key_frames",
        "expr:gte(t,n_forced*2)",
        ...(probe.hasAudio ? ["-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "48000"] : []),
        "-movflags",
        "+faststart",
        outFile,
      );
      outputs.push({
        name: rung.name,
        filePath: outFile,
        width: rung.width,
        height: rung.height,
        frameRate: fps,
        hasAudio: probe.hasAudio,
      });
    }
  }

  await runFfmpegWithProgress(args, {
    durationSeconds: probe.durationSeconds,
    signal,
    onProgress: onProgress ? (update) => onProgress(update.percent) : undefined,
  });

  return outputs;
}

export interface PackagedRenditionResult {
  name: string;
  width: number;
  height: number;
  bandwidth: number;
  averageBandwidth: number;
  codecs: string;
  playlistTemplate: string;
  segments: Array<{ filename: string; encryptedBytes: Buffer }>;
}

const KEY_URI_PLACEHOLDER = "{{KEY_URI}}";

/**
 * Segments a clean rendition into 6-second MPEG-TS chunks using FFmpeg (`-progress pipe:1`),
 * encrypts every segment with AES-128-CBC + PKCS#7, and returns the playlist template
 * with a key placeholder (never embedding key bytes or key URLs in storage).
 */
export async function packageRenditionToHls(params: {
  inputPath: string;
  workDir: string;
  name: string;
  width: number;
  height: number;
  hasAudio: boolean;
  durationSeconds?: number | undefined;
  contentKey: Buffer;
  signal?: AbortSignal | undefined;
  onProgress?: ((percent: number) => void | Promise<void>) | undefined;
}): Promise<PackagedRenditionResult> {
  const {
    inputPath,
    workDir,
    name,
    width,
    height,
    hasAudio,
    durationSeconds,
    contentKey,
    signal,
    onProgress,
  } = params;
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
      durationSeconds,
      signal,
      onProgress: onProgress ? (update) => onProgress(update.percent) : undefined,
    },
  );

  const lines = (await readFile(rawPlaylist, "utf8")).split("\n");
  const iv = randomBytes(16);
  const ivHex = iv.toString("hex");
  const outputLines: string[] = [];
  const segments: Array<{ filename: string; encryptedBytes: Buffer }> = [];

  let keyInserted = false;
  let peakBitrate = 0;
  let totalBits = 0;
  let totalDuration = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.startsWith("#EXTINF:")) {
      if (!keyInserted) {
        outputLines.push(`#EXT-X-KEY:METHOD=AES-128,URI="${KEY_URI_PLACEHOLDER}",IV=0x${ivHex}`);
        keyInserted = true;
      }
      const segmentDuration = Number.parseFloat(line.slice("#EXTINF:".length));
      const filename = (lines[i + 1] ?? "").trim();
      if (!filename || !(segmentDuration > 0)) {
        outputLines.push(line);
        continue;
      }

      const plainPath = join(workDir, filename);
      const plainBytes = await readFile(plainPath);
      const cipher = createCipheriv("aes-128-cbc", contentKey, iv);
      const encryptedBytes = Buffer.concat([cipher.update(plainBytes), cipher.final()]);

      const segStat = await stat(plainPath);
      const bits = Math.max(encryptedBytes.length, segStat.size) * 8;
      peakBitrate = Math.max(peakBitrate, bits / segmentDuration);
      totalBits += bits;
      totalDuration += segmentDuration;

      segments.push({ filename, encryptedBytes });
      outputLines.push(line);
      outputLines.push(filename);
      i += 1;
    } else if (line.length > 0 || i < lines.length - 1) {
      outputLines.push(line);
    }
  }

  if (segments.length === 0) {
    throw new ProcessingError("package_no_segments", "FFmpeg produced zero HLS segments", true);
  }

  return {
    name,
    width,
    height,
    bandwidth: Math.ceil(peakBitrate),
    averageBandwidth: Math.ceil(totalBits / totalDuration),
    codecs: hasAudio ? "avc1.64001f,mp4a.40.2" : "avc1.64001f",
    playlistTemplate: `${outputLines.join("\n").trimEnd()}\n`,
    segments,
  };
}

/** Captures JPEG and WebP poster frames at 10% of the video duration. */
export async function extractPosterFrames(params: {
  sourcePath: string;
  outputDir: string;
  durationSeconds?: number | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((percent: number) => void | Promise<void>) | undefined;
}): Promise<{ jpegPath: string; webpPath: string }> {
  const { sourcePath, outputDir, durationSeconds, signal, onProgress } = params;
  await mkdir(outputDir, { recursive: true });
  const seekSeconds =
    durationSeconds !== undefined && durationSeconds > 0
      ? Math.max(0, durationSeconds * 0.1)
      : 0;
  const jpegPath = join(outputDir, "poster.jpg");
  const webpPath = join(outputDir, "poster.webp");

  await runFfmpegWithProgress(
    [
      "-hide_banner",
      "-nostdin",
      "-y",
      "-ss",
      seekSeconds.toFixed(3),
      "-i",
      sourcePath,
      "-frames:v",
      "1",
      "-q:v",
      "2",
      jpegPath,
      "-frames:v",
      "1",
      "-c:v",
      "libwebp",
      "-quality",
      "85",
      webpPath,
    ],
    {
      durationSeconds: 1,
      signal,
      onProgress: onProgress ? (update) => onProgress(update.percent) : undefined,
    },
  );

  return { jpegPath, webpPath };
}
