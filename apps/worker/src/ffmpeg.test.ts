import type { RenditionName } from "@open-vod/core";
import { describe, expect, it } from "vitest";
import {
  FfmpegProgressParser,
  h264CodecString,
  runFfmpegWithProgress,
  selectFrameRate,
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
});

describe("selectTranscodeLadder", () => {
  const ladder = (width: number, height: number) =>
    selectTranscodeLadder({ width, height }).map((r) => `${r.name}:${r.width}x${r.height}`);

  it("never upscales", () => {
    expect(ladder(1280, 720)).toEqual(["360p:640x360", "480p:854x480", "720p:1280x720"]);
    expect(ladder(640, 360)).toEqual(["360p:640x360"]);
    expect(ladder(426, 240)).toEqual(["240p:426x240"]);
    expect(ladder(3840, 2160).at(-1)).toBe("1080p:1920x1080");
  });

  it("adds a rendition at the size of a source between two rungs", () => {
    expect(ladder(960, 540)).toEqual(["360p:640x360", "480p:854x480", "540p:960x540"]);
  });

  it("does not add a rendition that is hardly bigger than the one below it", () => {
    const names = selectTranscodeLadder({ width: 1300, height: 732 }).map((r) => r.name);
    expect(names).toEqual(["360p", "480p", "720p"]);
  });

  it("keeps portrait videos upright", () => {
    expect(ladder(1080, 1920)).toEqual([
      "360p:360x640",
      "480p:480x854",
      "720p:720x1280",
      "1080p:1080x1920",
    ]);
  });

  it("never gives two renditions the same name", () => {
    // Both renditions would be written to the same file.
    expect(ladder(720, 1600).slice(2)).toEqual(["720p:576x1280", "900p:720x1600"]);
    expect(ladder(1440, 720).slice(2)).toEqual(["720p:1280x640", "810p:1440x720"]);
    expect(ladder(1000, 480).slice(1)).toEqual(["480p:854x410", "562p:1000x480"]);
  });

  it("fits other shapes inside the box of every rung", () => {
    // 4:3 is limited by its height, 21:9 by its width.
    expect(ladder(1440, 1080)[3]).toBe("1080p:1440x1080");
    expect(ladder(2560, 1080)[3]).toBe("1080p:1920x810");
  });

  it("only makes the renditions the library chose", () => {
    const names = (height: number, chosen: RenditionName[]) =>
      selectTranscodeLadder({ width: (height * 16) / 9, height }, chosen).map((r) => r.name);
    expect(names(1080, ["480p", "720p"])).toEqual(["480p", "720p"]);
    expect(names(1080, ["1080p", "360p"])).toEqual(["360p", "1080p"]);
    // A source smaller than every chosen rendition keeps its own size: there must be one to play.
    expect(names(720, ["1080p"])).toEqual(["720p"]);
    expect(names(720, ["360p", "1080p"])).toEqual(["360p", "720p"]);
  });

  it("scales the bitrate cap with the number of pixels", () => {
    const [small] = selectTranscodeLadder({ width: 426, height: 240 });
    expect(small!.maxrateKbps).toBeLessThan(800);
    expect(small!.bufsizeKbps).toBe(small!.maxrateKbps * 2);
  });
});

describe("selectFrameRate", () => {
  it.each([
    [23.976, "24000/1001"],
    [25, "25"],
    [29.97, "30000/1001"],
    [60, "60"],
    [120, "60"],
    [27.3, "30"],
    [52, "60"],
    [5, "5"],
    [0.5, "1"],
  ])("turns %s fps into %s", (source, expected) => {
    expect(selectFrameRate(source).expression).toBe(expected);
  });
});

describe("h264CodecString", () => {
  it("writes profile and level the way browsers expect", () => {
    expect(h264CodecString("High", 40)).toBe("avc1.640028");
    expect(h264CodecString("Main", 31)).toBe("avc1.4D401F");
    expect(h264CodecString("Constrained Baseline", 30)).toBe("avc1.42E01E");
  });
});
