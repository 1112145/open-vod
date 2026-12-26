import { execFileSync, spawnSync } from "node:child_process";
import { createDecipheriv, randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countContentKeys } from "@open-vod/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  encodeAudio,
  encodeChunk,
  type EncodingPlan,
  joinChunks,
  planChunks,
  splitTimeline,
} from "./chunks.js";
import type { Encoder } from "./encoder.js";
import {
  extractPosterFrames,
  packageAudioToHls,
  packageRenditionToHls,
  probeMediaFile,
  readPackagingOffset,
  selectAudioTracks,
  selectTranscodeLadder,
  transcodeMediaToRenditions,
} from "./ffmpeg.js";

const encoder: Encoder = { transcoder: "ffmpeg", preset: "ultrafast" };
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

/** Time, length and kind of every packet: what players and the packager see of a file. */
function packets(file: string, stream: "v" | "a"): string[] {
  const out = execFileSync(
    "ffprobe",
    [
      ...`-v error -select_streams ${stream}:0 -show_entries packet=pts,duration,flags`.split(" "),
      ..."-of csv=p=0".split(" "),
      file,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return out.toString().trim().split("\n").sort();
}

/** The time of the first sound in a segment, in seconds. */
const soundStart = (file: string): number =>
  Math.min(...packets(file, "a").map((packet) => Number.parseInt(packet, 10))) / 90_000;

/** How much the least similar pair of frames has in common, in dB. */
function worstSimilarity(one: string, other: string): number {
  const { stderr } = spawnSync("ffmpeg", ["-i", one, "-i", other, "-lavfi", "psnr", "-f", "null", "-"]);
  return Number(/min:([\d.]+)/.exec(stderr.toString())?.[1]);
}

it("cuts the time line at keyframes", () => {
  expect(splitTimeline(100, 31, 25)).toEqual([
    { startFrame: 0, endFrame: 800 },
    { startFrame: 800, endFrame: 1600 },
    { startFrame: 1600, endFrame: null },
  ]);
  // The first frame at or after 20 seconds, which is where the encoder puts the keyframe.
  expect(splitTimeline(41, 20, 30_000 / 1001)[1]).toEqual({ startFrame: 600, endFrame: null });
  expect(splitTimeline(12, 20, 25)).toEqual([{ startFrame: 0, endFrame: null }]);
});

describe("the sound tracks viewers can choose from", () => {
  const labels = (...tags: { language?: string; title?: string }[]) =>
    selectAudioTracks(tags.map((entry) => ({ tags: entry }))).map(({ index, label }) => [index, label]);

  it("are those with a language, after the first one", () => {
    expect(labels({ language: "eng" }, { language: "vie" })).toEqual([[0, "English"], [1, "Tiếng Việt"]]);
    expect(labels({}, { language: "jpn" })).toEqual([[0, "Original"], [1, "日本語"]]);
  });
  it("leave out the microphones of cameras and screen recorders", () => {
    expect(labels({}, {}, { language: "und", title: "Microphone" })).toEqual([]);
    expect(labels({ language: "eng" }, { language: "eng" })).toEqual([]);
  });
  it("tell two in the same language apart by their title", () => {
    expect(labels({ language: "eng" }, { language: "eng", title: "Commentary" })).toEqual([
      [0, "English"],
      [1, "English (Commentary)"],
    ]);
  });
  it("are none when there is only one", () => {
    expect(labels({ language: "eng" })).toEqual([]);
    expect(labels()).toEqual([]);
  });
});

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
      encoder,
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

  it.each([
    ["29.97 frames per second", "30000/1001", "null", "chunks-a.mp4"],
    // Nothing changes from second 7 to 12, so the chunk that starts at 10 has to look back.
    ["a screen recording that stands still", "30", "select='not(between(t,7,12))*lt(mod(n,7),5)'", "chunks-b.mp4"],
    ["a file without an index", "25", "null", "chunks-c.ts"],
  ])("gives the same result in chunks: %s", async (_name, rate, filter, name) => {
    ffmpeg(
      ...`-f lavfi -i testsrc2=size=640x480:rate=${rate}:duration=31 -f lavfi -i sine=duration=33`.split(" "),
      ...["-vf", filter, "-fps_mode", "vfr"],
      ..."-c:v libx264 -preset ultrafast -crf 12 -g 250 -pix_fmt yuv420p -c:a aac".split(" "),
      at(name),
    );
    const sourcePath = at(name);
    const probe = await probeMediaFile(sourcePath);
    const ladder = selectTranscodeLadder(probe);
    const { sourceStart, chunks } = (await planChunks({ sourcePath, probe, chunkSeconds: 10 }))!;
    expect(chunks).toHaveLength(3);
    const plan: EncodingPlan = { first: [], chunked: ladder, probe, encoder, sourceStart, chunks };
    const chunksDir = at(`${name}-chunks`);
    for (const index of chunks.keys()) {
      const outputDir = join(chunksDir, String(index));
      await encodeChunk({ input: sourcePath, outputDir, plan, index });
    }
    const audioPath = join(chunksDir, "audio.m4a");
    await encodeAudio({ sourcePath, outputPath: audioPath });
    const joined = await joinChunks({ plan, chunksDir, outputDir: at(`${name}-joined`), audioPath });
    const whole = await transcodeMediaToRenditions({
      sourcePath,
      outputDir: at(`${name}-whole`),
      probe,
      encoder,
    });
    expect(joined.map((file) => file.name)).toEqual(whole.map((file) => file.name));
    for (const [index, { filePath }] of joined.entries()) {
      const expected = whole[index]!.filePath;
      expect(packets(filePath, "v")).toEqual(packets(expected, "v"));
      expect(packets(filePath, "a")).toEqual(packets(expected, "a"));
      expect(worstSimilarity(filePath, expected)).toBeGreaterThan(30);
    }
  }, 120_000);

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
      encoder,
    });
    expect(await probeMediaFile(rendition!.filePath)).toMatchObject({ fps: 60, hasAudio: false });
  }, 60_000);

  it("packages every language in step with the picture", async () => {
    ffmpeg(
      ..."-f lavfi -i testsrc2=size=640x360:rate=30:duration=14".split(" "),
      ..."-f lavfi -i sine=frequency=440:duration=14 -f lavfi -i sine=frequency=880:duration=10".split(" "),
      ..."-map 0:v -map 1:a -map 2:a -map 1:a -c:v libx264 -preset ultrafast -pix_fmt yuv420p".split(" "),
      ..."-c:a aac -metadata:s:a:0 language=eng -metadata:s:a:1 language=vie".split(" "),
      at("languages.mkv"),
    );
    const sourcePath = at("languages.mkv");
    const probe = await probeMediaFile(sourcePath);
    expect(probe.audioTracks).toEqual([
      { index: 0, language: "en", label: "English" },
      { index: 1, language: "vi", label: "Tiếng Việt" },
    ]);

    const [rendition] = await transcodeMediaToRenditions({
      sourcePath,
      outputDir: at("languages"),
      probe,
      encoder,
    });
    const dubbed = at("dubbed.m4a");
    await encodeAudio({
      sourcePath,
      outputPath: dubbed,
      track: 1,
      durationSeconds: probe.durationSeconds,
    });
    const key = randomBytes(16);
    const firstSoundOf = async (name: string, run: typeof packageAudioToHls | typeof packageRenditionToHls) => {
      let first: Buffer | undefined;
      const packaged = await run({
        ...rendition!,
        name,
        inputPath: name === "360p" ? rendition!.filePath : dubbed,
        workDir: at(`languages-${name}`),
        rotationSegments: 0,
        offsetSeconds: await readPackagingOffset(rendition!.filePath),
        loadContentKeys: async () => [key],
        onSegment: async (filename, bytes) => {
          if (filename === "seg_00000.ts") first = bytes;
        },
      });
      const iv = Buffer.from(/IV=0x([0-9a-f]{32})/.exec(packaged.playlistTemplate)![1]!, "hex");
      const decipher = createDecipheriv("aes-128-cbc", key, iv);
      const path = at(`first-${name}.ts`);
      await writeFile(path, Buffer.concat([decipher.update(first!), decipher.final()]));
      return { time: soundStart(path), packaged };
    };
    const inVideo = await firstSoundOf("360p", packageRenditionToHls);
    const alone = await firstSoundOf("audio-1", packageAudioToHls);
    // Without the offset it would come 40 milliseconds or more too early.
    expect(Math.abs(alone.time - inVideo.time)).toBeLessThan(0.002);

    // It is shorter in the source. Silence fills the rest, or players would wait at its end.
    const seconds = [...alone.packaged.playlistTemplate.matchAll(/#EXTINF:([\d.]+)/g)]
      .map((match) => Number(match[1]))
      .reduce((sum, length) => sum + length, 0);
    expect(seconds).toBeCloseTo(probe.durationSeconds, 0);
    expect(alone.packaged.bandwidth).toBeLessThan(200_000);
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
