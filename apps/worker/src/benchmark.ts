/**
 * Measures how fast this machine encodes, with the same FFmpeg command the worker uses.
 *
 *   node apps/worker/dist/benchmark.js [video file] [seconds]
 */
import { spawnSync } from "node:child_process";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { TRANSCODERS, X264_PRESETS } from "@open-vod/core";
import { checkEncoder, type Encoder } from "./encoder.js";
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

function readChoice<T extends string>(name: string, choices: readonly T[], fallback: T): T {
  const value = process.env[name]?.trim() || fallback;
  const choice = choices.find((known) => known === value);
  if (!choice) throw new Error(`${name} must be one of ${choices.join(", ")}`);
  return choice;
}

async function main(): Promise<void> {
  const [file, rawSeconds = "20"] = process.argv.slice(2);
  const seconds = Number(rawSeconds);
  if (!Number.isInteger(seconds) || seconds < 1) {
    throw new Error("Usage: node apps/worker/dist/benchmark.js [video file] [seconds]");
  }
  const encoder: Encoder = {
    transcoder: readChoice("TRANSCODER", TRANSCODERS, "ffmpeg"),
    preset: readChoice("TRANSCODE_PRESET", X264_PRESETS, "veryfast"),
  };
  await checkEncoder(encoder);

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
      encoder,
    });
    const elapsed = (performance.now() - startedAt) / 1000;
    const speed = probe.durationSeconds / elapsed;

    console.log(`CPU         ${cpus()[0]?.model.trim() ?? "unknown"}, ${cpus().length} threads`);
    console.log(`Source      ${probe.width}x${probe.height}, ${probe.fps.toFixed(2)} fps, ${probe.durationSeconds.toFixed(1)} s${file ? "" : " (generated)"}`);
    console.log(`Renditions  ${outputs.map((output) => output.name).join(", ")}, ${encoder.transcoder}, preset ${encoder.preset}`);
    console.log(`Time        ${elapsed.toFixed(1)} s`);
    console.log(`Speed       ${speed.toFixed(2)} minutes of video per minute`);
    console.log(`            An hour of video like this takes about ${Math.ceil(60 / speed)} minutes.`);
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
