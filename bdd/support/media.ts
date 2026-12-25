import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const cacheDir = join(tmpdir(), "open-vod-bdd-media");

/** Makes a media file with FFmpeg once and keeps it for the next runs. */
export async function makeMedia(name: string, args: string[]): Promise<string> {
  const hash = createHash("sha256").update(JSON.stringify(args)).digest("hex").slice(0, 12);
  const extension = extname(name);
  const path = join(cacheDir, `${name.slice(0, -extension.length)}-${hash}${extension}`);
  if (existsSync(path)) return path;
  await mkdir(cacheDir, { recursive: true });
  const partial = `${path}.${process.pid}${extension}`;
  await run("ffmpeg", ["-hide_banner", "-v", "error", "-nostdin", "-y", ...args, partial], {
    maxBuffer: 16 * 1024 * 1024,
  });
  await rename(partial, path);
  return path;
}

const AUDIO = ["-c:a", "aac", "-b:a", "64k", "-ar", "48000", "-ac", "2"];
const fastVideo = (fps: number): string[] => [
  "-c:v", "libx264", "-preset", "ultrafast", "-crf", "35", "-pix_fmt", "yuv420p", "-r", String(fps),
  // A keyframe every 2 seconds, like the clean renditions the worker makes.
  "-force_key_frames", "expr:gte(t,n_forced*2)", "-sc_threshold", "0",
];

export interface ClipOptions {
  width: number;
  height: number;
  seconds: number;
  fps?: number;
  audio?: boolean;
}

/** A moving test picture with a tone. */
export function makeClip(options: ClipOptions): Promise<string> {
  const { width, height, seconds, fps = 30, audio = true } = options;
  return makeMedia(`clip-${width}x${height}-${seconds}s.mp4`, [
    "-f", "lavfi", "-i", `testsrc2=size=${width}x${height}:rate=${fps}:duration=${seconds}`,
    ...(audio ? ["-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`] : []),
    ...fastVideo(fps), ...(audio ? AUDIO : []), "-movflags", "+faststart",
  ]);
}

/** Many copies of a short clip, one after another: a long file that takes no time to make. */
export async function makeLongClip(options: ClipOptions & { loopSeconds?: number }): Promise<string> {
  const loopSeconds = options.loopSeconds ?? 10;
  const clip = await makeClip({ ...options, seconds: loopSeconds });
  return makeMedia(`long-${options.width}x${options.height}-${options.seconds}s.mp4`, [
    "-stream_loop", String(Math.ceil(options.seconds / loopSeconds)), "-i", clip,
    "-t", String(options.seconds), "-c", "copy", "-movflags", "+faststart",
  ]);
}

export interface StreamInfo {
  codec_type: string;
  codec_name: string;
  profile?: string;
  width?: number;
  height?: number;
  channels?: number;
  sample_rate?: string;
  avg_frame_rate?: string;
}

export async function probe(input: string): Promise<{
  streams: StreamInfo[];
  format: { duration?: string; bit_rate?: string; format_name?: string };
}> {
  const { stdout } = await run(
    "ffprobe",
    ["-v", "error", "-of", "json", "-show_streams", "-show_format", input],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(stdout) as Awaited<ReturnType<typeof probe>>;
}

/** Timestamps of the keyframes, in seconds. */
export async function keyframeTimes(input: string): Promise<number[]> {
  const { stdout } = await run(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0", input],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return stdout
    .split("\n")
    .filter((line) => line.includes(",K"))
    .map((line) => Number(line.split(",")[0]));
}

/** Time, length and kind of every packet of a stream, in order of time. */
export async function listPackets(input: string, stream: "v" | "a"): Promise<string[]> {
  const { stdout } = await run(
    "ffprobe",
    ["-v", "error", "-select_streams", `${stream}:0`, "-show_entries", "packet=pts,duration,flags", "-of", "csv=p=0", input],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return stdout.trim().split("\n").sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
}

/** Decodes a whole file and returns what FFmpeg says about it: nothing when it is intact. */
export async function decodeErrors(input: string): Promise<string> {
  const { stderr } = await run(
    "ffmpeg",
    ["-v", "error", "-nostdin", "-i", input, "-f", "null", "-"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return stderr.trim();
}

/** The average colour of a part of one frame, as [red, green, blue]. */
export async function averageColour(
  input: string,
  { at = 0, crop = "iw:ih:0:0" }: { at?: number; crop?: string } = {},
): Promise<[number, number, number]> {
  const { stdout } = await run(
    "ffmpeg",
    [
      "-v", "error", "-nostdin", ...(at > 0 ? ["-ss", String(at)] : []), "-i", input,
      "-frames:v", "1", "-vf", `crop=${crop},scale=1:1:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ],
    { encoding: "buffer" },
  );
  return [stdout[0] ?? 0, stdout[1] ?? 0, stdout[2] ?? 0];
}

/**
 * Plays the start of an HLS stream with FFmpeg, which reads playlists, keys and segments the way
 * a native player does, and returns how many frames it decoded.
 */
export async function playNatively(manifestUrl: string, seconds = 6): Promise<number> {
  const { stdout } = await run("ffmpeg", [
    "-v", "error", "-xerror", "-nostdin", "-allowed_extensions", "ALL", "-i", manifestUrl,
    "-t", String(seconds), "-map", "0:v:0", "-f", "null", "-progress", "pipe:1", "-",
  ], { timeout: 60_000 });
  return Number([...stdout.matchAll(/^frame=\s*(\d+)/gm)].at(-1)?.[1] ?? 0);
}
