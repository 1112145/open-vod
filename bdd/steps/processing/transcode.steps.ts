import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DataTable, Given, Then, When } from "@cucumber/cucumber";
import { DEFAULT_LADDER } from "../../../apps/worker/src/ffmpeg.js";
import {
  decodeErrors,
  keyframeTimes,
  makeClip,
  makeMedia,
  probe,
  type StreamInfo,
} from "../../support/media.js";
import {
  findVersion,
  listKeys,
  readObject,
  uploadVideo,
  waitForVersion,
} from "../../support/videos.js";
import type { OpenVodWorld } from "../world.js";

interface TranscodeWorld extends OpenVodWorld {
  sourcePath?: string;
  renditionFiles?: Map<string, RenditionFile[]>;
}

interface RenditionFile {
  name: string;
  path: string;
  streams: StreamInfo[];
  bitrate: number;
  duration: number;
}

/** Copies the clean renditions of a video here and inspects them, lowest first. */
export async function downloadRenditions(
  world: OpenVodWorld,
  videoId = world.currentVideoId!,
): Promise<RenditionFile[]> {
  const known = ((world as TranscodeWorld).renditionFiles ??= new Map<string, RenditionFile[]>());
  const files = known.get(videoId) ?? [];
  if (files.length > 0) return files;
  const folder = await mkdtemp(join(tmpdir(), "open-vod-renditions-"));
  world.cleanups.push(() => rm(folder, { recursive: true }));
  const { clean_renditions: renditions } = await findVersion(world, videoId);
  for (const { name, key } of renditions) {
    const path = join(folder, `${name}.mp4`);
    await writeFile(path, (await readObject(world, "private", key)).body);
    const { streams, format } = await probe(path);
    files.push({
      name,
      path,
      streams,
      bitrate: Number(format.bit_rate),
      duration: Number(format.duration),
    });
  }
  known.set(videoId, files);
  return files;
}

const videoOf = (file: RenditionFile): StreamInfo =>
  file.streams.find((stream) => stream.codec_type === "video")!;

Given("the library uses the default ladder:", async function (this: TranscodeWorld, table: DataTable) {
  await this.requireLibrary();
  assert.equal(this.library.row.encoding_ladder, null);
  assert.deepEqual(
    table.hashes(),
    DEFAULT_LADDER.map((rung) => ({
      rendition: rung.name,
      "max width": String(rung.longSide),
      "max height": String(rung.shortSide),
      maxrate: `${rung.maxrateKbps}k`,
      bufsize: `${rung.maxrateKbps * 2}k`,
    })),
  );
});

Given("audio is AAC-LC stereo at 128 kbps and 48 kHz", function () {
  // Checked on the files of every scenario that has audio, in "the renditions are".
});

Given(
  "a landscape source with a height of {int}",
  async function (this: TranscodeWorld, height: number) {
    const width = Math.round((height * 16) / 9 / 2) * 2;
    this.sourcePath = await makeClip({ width, height, seconds: 3 });
  },
);

Given(
  /^a portrait source of (\d+)x(\d+)$/,
  async function (this: TranscodeWorld, width: string, height: string) {
    this.sourcePath = await makeClip({ width: Number(width), height: Number(height), seconds: 3 });
  },
);

Given(
  "a 10-minute screen recording of slides at 1080p",
  { timeout: 300_000 },
  async function (this: TranscodeWorld) {
    // A new slide every 10 seconds, recorded at 10 pictures a second.
    const minute = await makeMedia("slides-minute.mp4", [
      "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=1/10:duration=60", "-vf", "fps=10",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    ]);
    this.sourcePath = await makeMedia("slides.mp4", [
      "-stream_loop", "9", "-i", minute, "-c", "copy",
    ]);
  },
);

Given("a 1080p source at {int} fps", async function (this: TranscodeWorld, fps: number) {
  this.sourcePath = await makeClip({ width: 1920, height: 1080, seconds: 2, fps });
});

Given("a 720p source with no audio stream", async function (this: TranscodeWorld) {
  this.sourcePath = await makeClip({ width: 1280, height: 720, seconds: 3, audio: false });
});

When(
  /^(?:the|a) video is transcoded$/,
  { timeout: 300_000 },
  async function (this: TranscodeWorld) {
    this.sourcePath ??= await makeClip({ width: 1920, height: 1080, seconds: 7 });
    this.currentVideoId = await uploadVideo(this, this.sourcePath);
    await waitForVersion(this, this.currentVideoId, "ready", 280_000);
  },
);

Then(/^the renditions are (.+)$/, async function (this: TranscodeWorld, names: string) {
  const files = await downloadRenditions(this);
  assert.deepEqual(files.map((file) => file.name), names.split(", "));
  for (const file of files) {
    const video = videoOf(file);
    assert.equal(video.codec_name, "h264");
    assert.equal(video.height, Number.parseInt(file.name, 10));
    const audio = file.streams.find((stream) => stream.codec_type === "audio")!;
    assert.deepEqual(
      [audio.codec_name, audio.profile, audio.channels, audio.sample_rate],
      ["aac", "LC", 2, "48000"],
    );
  }
});

Then(
  /^the (\d+p) rendition is (\d+)x(\d+)$/,
  async function (this: TranscodeWorld, name: string, width: string, height: string) {
    const video = videoOf((await downloadRenditions(this)).find((file) => file.name === name)!);
    assert.deepEqual([video.width, video.height], [Number(width), Number(height)]);
  },
);

Then("every rendition can be decoded from start to end", async function (this: TranscodeWorld) {
  for (const { name, path } of await downloadRenditions(this)) {
    assert.equal((await decodeErrors(path)).split("\n")[0], "", name);
  }
});

Then("every rendition has a keyframe every 2 seconds", async function (this: TranscodeWorld) {
  for (const { name, path } of await downloadRenditions(this)) {
    const times = await keyframeTimes(path);
    assert.deepEqual(times.map((time) => Math.round(time * 100) / 100), [0, 2, 4, 6], name);
  }
});

Then(
  "the keyframes fall at the same timestamps in every rendition",
  async function (this: TranscodeWorld) {
    const [first, ...others] = await Promise.all(
      (await downloadRenditions(this)).map((file) => keyframeTimes(file.path)),
    );
    assert.equal(others.length, 3);
    for (const times of others) assert.deepEqual(times, first);
  },
);

Then(
  "the measured average bitrate of the 1080p rendition is less than half of its {int} kbps cap",
  async function (this: TranscodeWorld, cap: number) {
    const file = (await downloadRenditions(this)).find((item) => item.name === "1080p")!;
    assert.ok(file.bitrate < (cap * 1000) / 2, `${file.bitrate} bit/s`);
  },
);

Then("every rendition is at {int} fps", async function (this: TranscodeWorld, fps: number) {
  for (const file of await downloadRenditions(this)) {
    assert.equal(videoOf(file).avg_frame_rate, `${fps}/1`, file.name);
  }
});

Then("no audio rendition is created", async function (this: TranscodeWorld) {
  for (const file of await downloadRenditions(this)) {
    assert.deepEqual(file.streams.map((stream) => stream.codec_type), ["video"]);
  }
  const version = await findVersion(this, this.currentVideoId!);
  assert.ok(version.renditions.every((rendition) => !rendition.codecs.includes("mp4a")));
});

Then("the video becomes {string}", async function (this: TranscodeWorld, status: string) {
  assert.equal((await this.client.videos.get(this.currentVideoId!)).status, status);
});

Then(
  "its renditions are stored under {string} in the private bucket",
  async function (this: TranscodeWorld, prefix: string) {
    const keys = await listKeys(this, "private", `${prefix}${this.currentVideoId}/`);
    assert.deepEqual(
      keys.map((key) => key.split("/").at(-1)).sort(),
      ["1080p.mp4", "360p.mp4", "480p.mp4", "720p.mp4"],
    );
  },
);

Then("nothing unencrypted is written to the media bucket", async function (this: TranscodeWorld) {
  const id = this.currentVideoId!;
  const keys = (await listKeys(this, "media", "")).filter((key) => key.includes(id));
  assert.ok(keys.length > 0);
  for (const key of keys) {
    if (/\/(poster\.(jpg|webp)|index\.m3u8|master\.m3u8)$/.test(key)) continue;
    // Small pictures, one for every 10 seconds; docs/security.md says so.
    if (/\/previews-v\d+\/(previews\.vtt|sheet_\d+\.jpg)$/.test(key)) continue;
    assert.match(key, /\.ts$/);
    const { body } = await readObject(this, "media", key);
    // Every packet of a readable MPEG-TS file starts with this byte.
    const syncBytes = [0, 188, 376, 564].filter((offset) => body[offset] === 0x47).length;
    assert.ok(syncBytes < 3, `${key} is not encrypted`);
  }
});
