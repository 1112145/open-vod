import { execFileSync, spawnSync } from "node:child_process";
import { createDecipheriv, randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countContentKeys } from "@open-vod/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  extractPosterFrames,
  packageRenditionToHls,
  probeMediaFile,
  transcodeMediaToRenditions,
} from "./ffmpeg.js";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

function ffmpeg(...args: string[]): void {
  execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args]);
}

function keyframeTimes(file: string): number[] {
  const out = execFileSync("ffprobe", [
    ..."-v error -select_streams v:0 -skip_frame nokey -show_entries frame=pts_time -of csv=p=0".split(" "),
    file,
  ]);
  return out
    .toString()
    .split("\n")
    .map((line) => Number.parseFloat(line))
    .filter(Number.isFinite);
}

/** Runs real media files through FFmpeg. Skipped on machines that do not have it. */
describe.skipIf(!hasFfmpeg)("media files", () => {
  let dir: string;
  const at = (name: string) => join(dir, name);

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "ovod-test-"));
    ffmpeg(
      ..."-f lavfi -i testsrc2=size=960x540:rate=30:duration=14 -f lavfi -i sine=duration=14".split(" "),
      ..."-c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest".split(" "),
      at("source.mp4"),
    );
  }, 60_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("probes size, frame rate, duration and audio", async () => {
    const probe = await probeMediaFile(at("source.mp4"));
    expect(probe).toMatchObject({ width: 960, height: 540, fps: 30, hasAudio: true });
    expect(probe.durationSeconds).toBeCloseTo(14, 1);
  });

  it("applies the rotation of phone videos", async () => {
    ffmpeg("-display_rotation", "90", "-i", at("source.mp4"), "-t", "1", "-c", "copy", at("phone.mp4"));
    expect(await probeMediaFile(at("phone.mp4"))).toMatchObject({ width: 540, height: 960 });
  });

  it("explains files that are not videos", async () => {
    await writeFile(at("text.mp4"), "this is not a video\n".repeat(50));
    await expect(probeMediaFile(at("text.mp4"))).rejects.toMatchObject({
      code: "invalid_media",
      retryable: false,
    });

    ffmpeg(..."-f lavfi -i color=red:size=64x64 -frames:v 1".split(" "), at("cover.png"));
    ffmpeg(
      ..."-f lavfi -i sine=duration=1 -i".split(" "),
      at("cover.png"),
      ..."-map 0 -map 1 -c:v mjpeg -disposition:v attached_pic".split(" "),
      at("song.mp3"),
    );
    await expect(probeMediaFile(at("song.mp3"))).rejects.toMatchObject({
      code: "no_video_stream",
      retryable: false,
    });
  });

  it("does not repeat the source address in errors", async () => {
    const url = "http://127.0.0.1:9/secret-object?X-Amz-Signature=abc";
    const error = await probeMediaFile(url).catch((e: Error) => e);
    expect(error).toMatchObject({ code: "source_unavailable", retryable: true });
    expect((error as Error).message).not.toContain("Signature");
  });

  it("encodes, packages and encrypts every rendition", async () => {
    const probe = await probeMediaFile(at("source.mp4"));
    const renditions = await transcodeMediaToRenditions({
      sourcePath: at("source.mp4"),
      outputDir: at("renditions"),
      probe,
      preset: "ultrafast",
    });
    expect(renditions.map((r) => r.name)).toEqual(["360p", "480p", "540p"]);
    for (const rendition of renditions) {
      const encoded = await probeMediaFile(rendition.filePath);
      expect(encoded).toMatchObject({ width: rendition.width, height: rendition.height, fps: 30 });
      expect(keyframeTimes(rendition.filePath)).toEqual([0, 2, 4, 6, 8, 10, 12]);
    }

    const rotationSegments = 2;
    const contentKeys: Buffer[] = [];
    const segments = new Map<string, Buffer>();
    const packaged = await packageRenditionToHls({
      ...renditions[0]!,
      inputPath: renditions[0]!.filePath,
      workDir: at("segments"),
      durationSeconds: probe.durationSeconds,
      rotationSegments,
      loadContentKeys: async (count) => {
        const keyCount = countContentKeys(count, rotationSegments);
        while (contentKeys.length < keyCount) contentKeys.push(randomBytes(16));
        return contentKeys;
      },
      onSegment: async (filename, bytes) => void segments.set(filename, bytes),
    });

    expect(packaged.segments).toBe(3);
    expect(packaged.codecs).toMatch(/^avc1\.[0-9A-F]{6},mp4a\.40\.2$/);
    expect(packaged.bandwidth).toBeGreaterThanOrEqual(packaged.averageBandwidth);
    // Plain segments are deleted as soon as they are encrypted.
    expect((await readdir(at("segments"))).filter((name) => name.endsWith(".ts"))).toEqual([]);

    // Follow the playlist the way a player does.
    const lines = packaged.playlistTemplate.split("\n");
    let key: { index: number; iv: Buffer } | undefined;
    const durations: number[] = [];
    const usedKeys = new Set<number>();
    for (const [i, line] of lines.entries()) {
      const tag = /^#EXT-X-KEY:METHOD=AES-128,URI="\{\{KEY_URI:(\d+)\}\}",IV=0x([0-9a-f]{32})$/.exec(line);
      if (tag) key = { index: Number(tag[1]), iv: Buffer.from(tag[2]!, "hex") };
      if (!line.startsWith("#EXTINF:")) continue;
      durations.push(Number.parseFloat(line.slice(8)));
      usedKeys.add(key!.index);
      const decipher = createDecipheriv("aes-128-cbc", contentKeys[key!.index]!, key!.iv);
      const plain = Buffer.concat([
        decipher.update(segments.get(lines[i + 1]!)!),
        decipher.final(),
      ]);
      expect(plain[0]).toBe(0x47); // MPEG-TS sync byte
      expect(plain.length % 188).toBe(0);
    }
    expect(durations.slice(0, 2)).toEqual([6, 6]);
    expect([...usedKeys]).toEqual([0, 1]);
    expect(packaged.playlistTemplate.match(/\{\{KEY_URI:\d+\}\}/g)).toHaveLength(2);
    for (const contentKey of contentKeys) {
      expect(packaged.playlistTemplate).not.toContain(contentKey.toString("hex"));
    }
  }, 60_000);

  it("caps the frame rate and works without audio", async () => {
    ffmpeg(
      ..."-f lavfi -i testsrc2=size=320x180:rate=120:duration=2 -c:v libx264 -preset ultrafast".split(" "),
      at("fast.mp4"),
    );
    const probe = await probeMediaFile(at("fast.mp4"));
    expect(probe).toMatchObject({ fps: 120, hasAudio: false });
    const [rendition] = await transcodeMediaToRenditions({
      sourcePath: at("fast.mp4"),
      outputDir: at("fast"),
      probe,
      preset: "ultrafast",
    });
    expect(await probeMediaFile(rendition!.filePath)).toMatchObject({ fps: 60, hasAudio: false });
  }, 60_000);

  it("takes the poster at 10% of the duration", async () => {
    // Red for the first second, blue afterwards: 10% of 14 seconds is in the blue part.
    ffmpeg(
      ..."-f lavfi -i color=red:size=160x90:rate=10:duration=1".split(" "),
      ..."-f lavfi -i color=blue:size=160x90:rate=10:duration=13".split(" "),
      ..."-filter_complex concat=n=2 -c:v libx264 -pix_fmt yuv420p".split(" "),
      at("colors.mp4"),
    );
    const { jpegPath, webpPath } = await extractPosterFrames({
      input: at("colors.mp4"),
      outputDir: at("poster"),
      durationSeconds: 14,
    });
    for (const file of [jpegPath, webpPath]) {
      const [red, , blue] = execFileSync("ffmpeg", [
        ..."-v error -i".split(" "),
        file,
        ..."-vf scale=1:1 -f rawvideo -pix_fmt rgb24 -".split(" "),
      ]);
      expect(blue).toBeGreaterThan(200);
      expect(red).toBeLessThan(50);
    }
  }, 60_000);
});
