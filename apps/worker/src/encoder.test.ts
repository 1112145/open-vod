import { describe, expect, it } from "vitest";
import { type Encoder, readEncoder, videoEncoderArgs } from "./encoder.js";

const target = { maxrateKbps: 2800, bufsizeKbps: 5600 };
const encoders: Encoder[] = [
  { transcoder: "ffmpeg", preset: "veryfast" },
  { transcoder: "ffmpeg-nvenc", preset: "veryfast" },
];

/** The value after an option. */
const valueOf = (args: string[], option: string): string | undefined =>
  args[args.indexOf(option) + 1];

describe("videoEncoderArgs", () => {
  it.each(encoders)("follows the same rules with $transcoder", (encoder) => {
    const args = videoEncoderArgs(encoder, target, { frameRate: 30_000 / 1001 });
    expect(valueOf(args, "-force_key_frames")).toBe("expr:gte(t,n_forced*2)");
    expect(valueOf(args, "-g")).toBe("60");
    expect(valueOf(args, "-maxrate")).toBe("2800k");
    expect(valueOf(args, "-bufsize")).toBe("5600k");
    expect(valueOf(args, "-profile:v")).toBe("high");
  });

  it("makes forced keyframes of NVENC points at which a player can start", () => {
    const args = videoEncoderArgs(encoders[1]!, target, { frameRate: 30 });
    expect(valueOf(args, "-c:v")).toBe("h264_nvenc");
    expect(valueOf(args, "-preset")).toBe("p4");
    expect(valueOf(args, "-forced-idr")).toBe("1");
    expect(valueOf(args, "-no-scenecut")).toBe("1");
  });

  it("counts keyframes from the last one that was due", () => {
    const args = videoEncoderArgs(encoders[0]!, target, { frameRate: 30, startSeconds: 0.02 });
    expect(valueOf(args, "-force_key_frames")).toBe("expr:gte(t+0.020000,n_forced*2)");
  });

  it("is chosen with TRANSCODER and TRANSCODE_PRESET", () => {
    expect(readEncoder({ TRANSCODER: "ffmpeg-nvenc", TRANSCODE_PRESET: "slow" })).toEqual({
      transcoder: "ffmpeg-nvenc",
      preset: "slow",
    });
  });
});
