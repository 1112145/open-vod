import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ProbeResult {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  hasAudio: boolean;
}

interface Stream {
  codec_type?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  tags?: { rotate?: string };
  side_data_list?: { rotation?: number }[];
}

export async function probe(path: string): Promise<ProbeResult> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error", "-print_format", "json", "-show_streams", "-show_format", path,
  ]);
  const info = JSON.parse(stdout) as { streams: Stream[]; format: { duration?: string } };
  const video = info.streams.find((s) => s.codec_type === "video");
  if (!video?.width || !video.height) throw new Error("source_has_no_video");

  // Phone videos store portrait frames as landscape plus a rotation; FFmpeg applies it when transcoding.
  const rotation = Math.abs(Number(video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0));
  const [width, height] = rotation === 90 || rotation === 270 ? [video.height, video.width] : [video.width, video.height];

  const rate = video.avg_frame_rate && video.avg_frame_rate !== "0/0" ? video.avg_frame_rate : video.r_frame_rate ?? "30/1";
  const [num, den] = rate.split("/").map(Number);
  const fps = den ? num / den : num;

  return {
    width,
    height,
    fps: Number.isFinite(fps) && fps > 0 ? fps : 30,
    durationSec: Number(info.format.duration ?? video.duration ?? 0),
    hasAudio: info.streams.some((s) => s.codec_type === "audio"),
  };
}
