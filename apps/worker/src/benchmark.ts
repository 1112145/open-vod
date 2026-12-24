/**
 * Measures how fast this machine encodes, with the same FFmpeg command the worker uses.
 *
 *   node apps/worker/dist/benchmark.js [video file] [seconds]
 */
import { spawnSync } from "node:child_process";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { X264_PRESETS } from "@open-vod/core";
import { probeMediaFile, transcodeMediaToRenditions } from "./ffmpeg.js";
import { withWorkDir } from "./workdir.js";

function ffmpeg(args: string[]): void {
  const result = spawnSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], {
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim());
}

/** Moving shapes and noise, because x264 rushes through a still picture. */
const generatedSource = (seconds: number): string[] => [
  ...["-f", "lavfi", "-i", `testsrc2=size=1920x1080:rate=30:duration=${seconds}`],
  ...["-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`],
  ...["-vf", "noise=alls=12:allf=t,format=yuv420p", "-c:v", "libx264", "-preset", "ultrafast"],
  ...["-crf", "18", "-c:a", "aac"],
];

async function main(): Promise<void> {
  const [file, rawSeconds = "20"] = process.argv.slice(2);
  const seconds = Number(rawSeconds);
  if (!Number.isInteger(seconds) || seconds < 1) {
    throw new Error("Usage: node apps/worker/dist/benchmark.js [video file] [seconds]");
  }
  const preset = process.env.TRANSCODE_PRESET?.trim() || "veryfast";
  if (!X264_PRESETS.some((known) => known === preset)) {
    throw new Error(`TRANSCODE_PRESET must be one of ${X264_PRESETS.join(", ")}`);
  }

  await withWorkDir("benchmark", async (workDir) => {
    const sourcePath = join(workDir, "source.mkv");
    ffmpeg([
      ...(file ? ["-i", resolve(file), "-t", String(seconds), "-c", "copy"] : generatedSource(seconds)),
      sourcePath,
    ]);
    const probe = await probeMediaFile(sourcePath);
    const startedAt = performance.now();
    const outputs = await transcodeMediaToRenditions({
      sourcePath,
      outputDir: join(workDir, "renditions"),
      probe,
      preset,
    });
    const elapsed = (performance.now() - startedAt) / 1000;
    const speed = probe.durationSeconds / elapsed;

    console.log(`CPU         ${cpus()[0]?.model.trim() ?? "unknown"}, ${cpus().length} threads`);
    console.log(`Source      ${probe.width}x${probe.height}, ${probe.fps.toFixed(2)} fps, ${probe.durationSeconds.toFixed(1)} s${file ? "" : " (generated)"}`);
    console.log(`Renditions  ${outputs.map((output) => output.name).join(", ")}, preset ${preset}`);
    console.log(`Time        ${elapsed.toFixed(1)} s`);
    console.log(`Speed       ${speed.toFixed(2)} minutes of video per minute`);
    console.log(`            An hour of video like this takes about ${Math.ceil(60 / speed)} minutes.`);
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
