import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "./config.js";
import { db, save, type Rendition } from "./db.js";
import { newContentKey, wrapKey } from "./keys.js";
import { KEY_URI_PLACEHOLDER } from "./playlists.js";
import { probe, type ProbeResult } from "./probe.js";
import { IMMUTABLE, downloadTo, sourceKey, uploadFile } from "./storage.js";

interface Rung {
  name: string;
  /** Target size of the shorter side, so portrait videos get the same ladder. */
  short: number;
  crf: number;
  maxrate: number;
  audio: number;
}

const LADDER: Rung[] = [
  { name: "360p", short: 360, crf: 23, maxrate: 1_000_000, audio: 96_000 },
  { name: "720p", short: 720, crf: 23, maxrate: 3_000_000, audio: 128_000 },
];

// H.264 levels: max macroblocks per second and per frame (ITU-T H.264, table A-1).
const LEVELS = [
  { name: "3.0", hex: "1e", mbps: 40_500, fs: 1_620 },
  { name: "3.1", hex: "1f", mbps: 108_000, fs: 3_600 },
  { name: "3.2", hex: "20", mbps: 216_000, fs: 5_120 },
  { name: "4.0", hex: "28", mbps: 245_760, fs: 8_192 },
  { name: "4.2", hex: "2a", mbps: 522_240, fs: 8_704 },
];

export const templateKey = (videoId: string, version: number, rendition: string) =>
  `templates/${videoId}/v${version}/${rendition}.m3u8`;
export const segmentPrefix = (videoId: string, version: number, rendition: string) =>
  `videos/${videoId}/v${version}/${rendition}`;

let queue: Promise<void> = Promise.resolve();

/** One video at a time, in process. The real worker uses pg-boss (docs/adr/0002-job-queue.md). */
export function enqueue(videoId: string): void {
  queue = queue.then(() => processVideo(videoId)).catch((err) => console.error(err));
}

async function processVideo(videoId: string): Promise<void> {
  const video = db.videos[videoId];
  if (!video) return;
  Object.assign(video, { status: "processing", progress: 0, error: undefined });
  save();
  const work = await mkdtemp(join(tmpdir(), "ovod-"));
  try {
    const source = join(work, "source");
    await downloadTo(config.s3.privateBucket, sourceKey(videoId), source);
    const info = await probe(source);
    const version = (video.version ?? 0) + 1;
    const key = newContentKey();
    const keyId = randomUUID();
    const keyFile = join(work, "content.key");
    await writeFile(keyFile, key, { mode: 0o600 });

    const rungs = pickRungs(info);
    const renditions: Rendition[] = [];
    for (const [index, rung] of rungs.entries()) {
      const size = outputSize(info, rung.short);
      const fps = Math.min(info.fps, 60);
      const level = h264Level(size.width, size.height, fps);
      const iv = randomBytes(16).toString("hex");
      const outDir = join(work, rung.name);
      await mkdir(outDir);
      // FFmpeg key info file: the URI written into the playlist, the key file, the IV.
      const keyInfo = join(work, `${rung.name}.keyinfo`);
      await writeFile(keyInfo, `${KEY_URI_PLACEHOLDER}\n${keyFile}\n${iv}\n`);

      await transcode({ source, info, rung, size, fps, level: level.name, keyInfo, outDir }, (done) => {
        video.progress = Math.min(99, Math.round(((index + done) / rungs.length) * 100));
      });

      const stats = await segmentStats(outDir);
      const prefix = segmentPrefix(videoId, version, rung.name);
      await mapLimit(stats.files, 8, (file) =>
        uploadFile(config.s3.mediaBucket, `${prefix}/${file}`, join(outDir, file), "video/mp2t", IMMUTABLE),
      );
      await uploadFile(
        config.s3.privateBucket,
        templateKey(videoId, version, rung.name),
        join(outDir, "index.m3u8"),
        "application/vnd.apple.mpegurl",
      );
      renditions.push({
        name: rung.name,
        width: size.width,
        height: size.height,
        frameRate: fps,
        bandwidth: stats.peak,
        averageBandwidth: stats.average,
        codecs: info.hasAudio ? `avc1.4d40${level.hex},mp4a.40.2` : `avc1.4d40${level.hex}`,
        iv,
        segments: stats.files.length,
      });
      save();
    }

    db.keys[keyId] = { id: keyId, videoId, version, wrapped: wrapKey(key, keyId) };
    Object.assign(video, { status: "ready", version, keyId, renditions, durationSec: info.durationSec, progress: 100 });
    save();
  } catch (err) {
    Object.assign(video, { status: "failed", error: err instanceof Error ? err.message : String(err) });
    save();
    console.error(`processing ${videoId} failed:`, err);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

function pickRungs(info: ProbeResult): Rung[] {
  const short = Math.min(info.width, info.height);
  const fitting = LADDER.filter((r) => r.short <= short);
  if (fitting.length) return fitting;
  // Smaller than the lowest rung: keep the source size, never upscale.
  return [{ ...LADDER[0], name: `${even(short)}p`, short: even(short) }];
}

function outputSize(info: ProbeResult, short: number) {
  const scale = short / Math.min(info.width, info.height);
  return info.width >= info.height
    ? { width: even(info.width * scale), height: short }
    : { width: short, height: even(info.height * scale) };
}

function h264Level(width: number, height: number, fps: number) {
  const frameMbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  return LEVELS.find((l) => frameMbs <= l.fs && frameMbs * fps <= l.mbps) ?? LEVELS[LEVELS.length - 1];
}

interface TranscodeJob {
  source: string;
  info: ProbeResult;
  rung: Rung;
  size: { width: number; height: number };
  fps: number;
  level: string;
  keyInfo: string;
  outDir: string;
}

function transcode(job: TranscodeJob, onProgress: (done: number) => void): Promise<void> {
  const { source, info, rung, size, fps, level, keyInfo, outDir } = job;
  const filters = [`scale=${size.width}:${size.height}`];
  if (info.fps > 60) filters.push("fps=60");
  const gop = Math.max(1, Math.round(fps * 2));
  const args = [
    "-hide_banner", "-nostdin", "-y", "-i", source,
    "-map", "0:v:0", ...(info.hasAudio ? ["-map", "0:a:0"] : []),
    "-vf", filters.join(","),
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-level:v", level, "-pix_fmt", "yuv420p",
    // Capped CRF: quality-driven, but never above maxrate.
    "-crf", String(rung.crf), "-maxrate", String(rung.maxrate), "-bufsize", String(rung.maxrate * 2),
    // A keyframe every 2 s, so 6 s segments always start on one.
    "-g", String(gop), "-keyint_min", String(gop), "-sc_threshold", "0",
    "-force_key_frames", "expr:gte(t,n_forced*2)",
    ...(info.hasAudio ? ["-c:a", "aac", "-b:a", String(rung.audio), "-ac", "2", "-ar", "48000"] : []),
    "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_segment_type", "mpegts",
    "-hls_key_info_file", keyInfo,
    "-hls_segment_filename", join(outDir, "seg_%05d.ts"),
    "-progress", "pipe:1", "-nostats",
    join(outDir, "index.m3u8"),
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.stdout.on("data", (chunk) => {
      const times = [...String(chunk).matchAll(/out_time_us=(\d+)/g)];
      const last = times.at(-1);
      if (last && info.durationSec > 0) onProgress(Math.min(1, Number(last[1]) / (info.durationSec * 1e6)));
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim().split("\n").slice(-3).join(" | ")}`)),
    );
  });
}

/** Measured peak and average bitrate of the segments (HLS BANDWIDTH and AVERAGE-BANDWIDTH). */
async function segmentStats(dir: string) {
  const lines = (await readFile(join(dir, "index.m3u8"), "utf8")).split("\n");
  const files: string[] = [];
  let peak = 0;
  let bits = 0;
  let seconds = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("#EXTINF:")) continue;
    const duration = parseFloat(lines[i].slice("#EXTINF:".length));
    const file = lines[i + 1]?.trim();
    if (!file || !(duration > 0)) continue;
    const size = (await stat(join(dir, file))).size * 8;
    peak = Math.max(peak, size / duration);
    bits += size;
    seconds += duration;
    files.push(file);
  }
  if (!files.length) throw new Error("ffmpeg_wrote_no_segments");
  return { files, peak: Math.ceil(peak), average: Math.ceil(bits / seconds) };
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}
