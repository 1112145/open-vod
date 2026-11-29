import { describe, expect, it } from "vitest";
import {
  FfmpegProgressParser,
  runFfmpegWithProgress,
  selectTranscodeLadder,
} from "./ffmpeg.js";

describe("FfmpegProgressParser & runFfmpegWithProgress", () => {
  it("parses chunked -progress pipe:1 output and clamps progress until end", () => {
    const parser = new FfmpegProgressParser(10);

    const first = parser.push("frame=30\nout_time_us=2500000\nprogress=con");
    expect(first).toEqual([]);

    const second = parser.push("tinue\nframe=90\nout_time_us=10500000\nprogress=continue\n");
    expect(second).toEqual([
      { percent: 25, outTimeSeconds: 2.5, progress: "continue" },
      { percent: 99, outTimeSeconds: 10.5, progress: "continue" },
    ]);

    const third = parser.push("out_time_us=N/A\nout_time=00:00:10.000000\nspeed=3.2x\nprogress=end\n");
    expect(third).toEqual([
      { percent: 100, outTimeSeconds: 10, progress: "end", speed: "3.2x" },
    ]);
  });

  it("streams progress updates from a subprocess and resolves at 100%", async () => {
    const observed: number[] = [];
    const script = `
      const steps = [
        "out_time_us=2000000\\nprogress=continue\\n",
        "out_time_us=6000000\\nprogress=continue\\n",
        "out_time_us=10000000\\nprogress=end\\n"
      ];
      let i = 0;
      const timer = setInterval(() => {
        process.stdout.write(steps[i++]);
        if (i === steps.length) {
          clearInterval(timer);
        }
      }, 25);
    `;

    await runFfmpegWithProgress(["-e", script], {
      command: process.execPath,
      injectProgressArgs: false,
      durationSeconds: 10,
      throttleMs: 0,
      onProgress: (u) => {
        observed.push(u.percent);
      },
    });

    expect(observed).toEqual([20, 60, 100]);
  });

  it("aborts the child process when AbortSignal fires", async () => {
    const controller = new AbortController();
    const promise = runFfmpegWithProgress(
      ["-e", "setTimeout(() => {}, 10000)"],
      {
        command: process.execPath,
        injectProgressArgs: false,
        signal: controller.signal,
      },
    );

    setTimeout(() => controller.abort(), 30);
    await expect(promise).rejects.toThrow(/aborted/i);
  });

  it("selects transcode ladder without upscaling", () => {
    expect(
      selectTranscodeLadder({ width: 1280, height: 720, fps: 30, durationSeconds: 10, hasAudio: true }).map(
        (r) => r.name,
      ),
    ).toEqual(["360p", "480p", "720p"]);

    expect(
      selectTranscodeLadder({ width: 1080, height: 1920, fps: 30, durationSeconds: 10, hasAudio: true }).map(
        (r) => `${r.name}:${r.width}x${r.height}`,
      ),
    ).toEqual(["360p:360x640", "480p:480x854", "720p:720x1280", "1080p:1080x1920"]);

    expect(
      selectTranscodeLadder({ width: 426, height: 240, fps: 30, durationSeconds: 10, hasAudio: false }).map(
        (r) => `${r.name}:${r.width}x${r.height}`,
      ),
    ).toEqual(["240p:426x240"]);
  });
});
