import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AppEnv, Transcoder, X264Preset } from "@open-vod/core";

/** How pictures are encoded. All chunks of one video need the same, or they cannot be joined. */
export interface Encoder {
  transcoder: Transcoder;
  preset: X264Preset;
}

export const DEFAULT_ENCODER: Encoder = { transcoder: "ffmpeg", preset: "veryfast" };

export const readEncoder = (
  env: Pick<AppEnv, "TRANSCODER" | "TRANSCODE_PRESET">,
): Encoder => ({ transcoder: env.TRANSCODER, preset: env.TRANSCODE_PRESET });

/** NVENC knows seven presets, from fast to good. */
const NVENC_PRESETS: Record<X264Preset, string> = {
  ultrafast: "p1",
  superfast: "p2",
  veryfast: "p4",
  faster: "p4",
  fast: "p5",
  medium: "p5",
  slow: "p6",
  slower: "p7",
  veryslow: "p7",
};

/** H.264 with a keyframe every 2 seconds, at the same times in every rendition. */
export function videoEncoderArgs(
  encoder: Encoder,
  target: { maxrateKbps: number; bufsizeKbps: number },
  options: {
    frameRate: number;
    /** The time of the first frame since the last moment at which a keyframe is due. */
    startSeconds?: number;
  },
): string[] {
  const { frameRate, startSeconds = 0 } = options;
  const time = startSeconds > 0 ? `t+${startSeconds.toFixed(6)}` : "t";
  // Both aim at a quality and use fewer bits for simple pictures. The limits are the same.
  const codec =
    encoder.transcoder === "ffmpeg-nvenc"
      ? [
          ...["-c:v", "h264_nvenc", "-preset", NVENC_PRESETS[encoder.preset], "-tune", "hq"],
          ...["-rc", "vbr", "-cq", "23", "-b:v", "0", "-bf", "2", "-spatial-aq", "1"],
          // Without this the forced keyframes would not be points at which a player can start.
          ...["-forced-idr", "1", "-no-scenecut", "1"],
        ]
      : ["-c:v", "libx264", "-preset", encoder.preset, "-crf", "23", "-sc_threshold", "0"];
  return [
    ...codec,
    ...["-profile:v", "high", "-pix_fmt", "yuv420p"],
    ...["-maxrate", `${target.maxrateKbps}k`, "-bufsize", `${target.bufsizeKbps}k`],
    ...["-g", String(Math.max(1, Math.round(frameRate * 2)))],
    ...["-force_key_frames", `expr:gte(${time},n_forced*2)`],
  ];
}

/** Encodes a few frames, so that a worker without a usable GPU says so when it starts. */
export async function checkEncoder(encoder: Encoder): Promise<void> {
  if (encoder.transcoder === "ffmpeg") return;
  const args = videoEncoderArgs(encoder, { maxrateKbps: 800, bufsizeKbps: 1600 }, { frameRate: 30 });
  const source = ["-f", "lavfi", "-i", "color=black:size=640x360:rate=30:duration=0.2"];
  try {
    await promisify(execFile)("ffmpeg", [
      ...["-v", "error", "-nostdin", ...source, ...args, "-f", "null", "-"],
    ]);
  } catch (error) {
    const reason = String((error as { stderr?: unknown }).stderr ?? error).trim().split("\n")[0];
    throw new Error(
      `TRANSCODER=${encoder.transcoder} needs an NVIDIA GPU that this worker can use: ${reason}`,
    );
  }
}
