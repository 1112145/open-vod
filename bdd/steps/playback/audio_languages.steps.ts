import assert from "node:assert/strict";
import { createDecipheriv } from "node:crypto";
import { Given, Then, When } from "@cucumber/cucumber";
import { makeMedia } from "../../support/media.js";
import { openHostPage, pressPlay } from "../../support/playback.js";
import { findVersion, listKeys, readObject, uploadVideo, waitForVersion } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

/** Each language is a tone of its own, so that a test can hear which one plays. */
const TONES: Record<string, number> = { English: 440, Vietnamese: 1760 };

let shared: { library: OpenVodWorld["library"]; videoId: string } | undefined;

Given(
  "a ready video with sound in English and Vietnamese",
  { timeout: 180_000 },
  async function (this: OpenVodWorld) {
    if (!shared) {
      const library = await this.createLibrary();
      await this.allowOrigins(this.pageOrigin);
      const path = await makeMedia("two-languages.mp4", [
        "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=60",
        "-f", "lavfi", "-i", `sine=frequency=${TONES.English}:duration=60`,
        "-f", "lavfi", "-i", `sine=frequency=${TONES.Vietnamese}:duration=60`,
        "-map", "0:v", "-map", "1:a", "-map", "2:a",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "35", "-pix_fmt", "yuv420p", "-c:a", "aac",
        "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=vie",
      ]);
      const videoId = await uploadVideo(this, path);
      await waitForVersion(this, videoId);
      shared = { library, videoId };
    }
    this.library = shared.library;
    this.currentVideoId = shared.videoId;
  },
);

Then(
  "the master playlist offers the sound {string} and {string}",
  async function (this: OpenVodWorld, first: string, second: string) {
    const session = await this.client.videos.createPlaybackSession(this.currentVideoId!, { viewerId: "u-1" });
    const playlist = await (await fetch(session.manifestUrl)).text();
    const names = [...playlist.matchAll(/^#EXT-X-MEDIA:.*NAME="([^"]+)"/gm)].map((match) => match[1]);
    assert.deepEqual(names, [first, second]);
    const uri = /URI="([^"]+)"/.exec(playlist)![1]!;
    assert.equal((await fetch(uri)).status, 200);
    assert.equal((await fetch(uri.replace(/token=.+$/, "token=wrong"))).status, 401);
  },
);

Then(
  "the video lists the sound {string} and {string}",
  async function (this: OpenVodWorld, first: string, second: string) {
    const { audioTracks } = await this.client.videos.get(this.currentVideoId!);
    assert.deepEqual(audioTracks.map(({ label }) => label), [first, second]);
  },
);

Then("the segments of the Vietnamese sound are encrypted", async function (this: OpenVodWorld) {
  const { media_prefix: prefix } = await findVersion(this, this.currentVideoId!);
  const keys = (await listKeys(this, "media", `${prefix}audio-1/`)).filter((key) => key.endsWith(".ts"));
  assert.ok(keys.length >= 10, `${keys.length} segments`);
  const { body } = await readObject(this, "media", keys[0]!);
  assert.notEqual(body[0], 0x47);
  const session = await this.client.videos.createPlaybackSession(this.currentVideoId!, { viewerId: "u-1" });
  const master = await (await fetch(session.manifestUrl)).text();
  const playlist = await (await fetch(/URI="([^"]+)"/.exec(master)![1]!)).text();
  const [, keyUrl, iv] = /URI="([^"]+)",IV=0x([0-9a-f]+)/.exec(playlist)!;
  const key = Buffer.from(await (await fetch(keyUrl!)).arrayBuffer());
  const decipher = createDecipheriv("aes-128-cbc", key, Buffer.from(iv!, "hex"));
  assert.equal(Buffer.concat([decipher.update(body), decipher.final()])[0], 0x47);
});

const play = async (world: OpenVodWorld, params: Record<string, string> = {}): Promise<void> => {
  await openHostPage(world, world.currentVideoId!, { params });
  await pressPlay(world);
  await world.waitForPlayback("the video to play", (state) => state.time > 0.5);
};

When("a viewer plays it", async function (this: OpenVodWorld) {
  await play(this);
});
When("they open it again", async function (this: OpenVodWorld) {
  await play(this);
});
When("a viewer plays it on a page in {string}", async function (this: OpenVodWorld, lang: string) {
  await play(this, { lang });
});

When("they choose the sound {string}", async function (this: OpenVodWorld, label: string) {
  await this.player.getByRole("button", { name: "Audio language" }).click();
  await this.player.getByRole("menuitemradio", { name: label }).click();
});

When("its keys are renewed", async function (this: OpenVodWorld) {
  const { version } = await findVersion(this, this.currentVideoId!);
  await this.client.videos.repackage(this.currentVideoId!);
  assert.equal((await waitForVersion(this, this.currentVideoId!)).version, version + 1);
});

/** The strongest frequency that the video plays now, in Hz. */
async function readTone(world: OpenVodWorld): Promise<number> {
  return world.player.locator("video").evaluate((video: HTMLVideoElement) => {
    const page = window as unknown as { analyser?: AnalyserNode };
    if (!page.analyser) {
      const context = new AudioContext();
      page.analyser = context.createAnalyser();
      page.analyser.fftSize = 8192;
      context.createMediaElementSource(video).connect(page.analyser).connect(context.destination);
    }
    const bins = new Float32Array(page.analyser.frequencyBinCount);
    page.analyser.getFloatFrequencyData(bins);
    const loudest = bins.reduce((best, value, index) => (value > bins[best]! ? index : best), 0);
    return (loudest * page.analyser.context.sampleRate) / page.analyser.fftSize;
  });
}

Then("they hear the {word} sound", async function (this: OpenVodWorld, language: string) {
  let tone = 0;
  await waitFor(`the ${language} sound`, async () => {
    tone = await readTone(this);
    return Math.abs(tone - TONES[language]!) < 20;
  }, { timeoutMs: 15_000 }).catch((error: Error) => {
    throw new Error(`${error.message}, but it was ${Math.round(tone)} Hz`);
  });
  const { time } = await this.waitForPlayback("the video to play", (state) => !state.paused);
  await this.waitForPlayback("the video to go on", (state) => state.time > time + 0.5);
});
