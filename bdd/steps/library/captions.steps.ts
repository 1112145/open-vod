import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { openDashboard } from "../../support/accounts.js";
import { createReadyVideo } from "../../support/videos.js";
import type { OpenVodWorld } from "../world.js";

const VTT = "WEBVTT\n\n00:01.000 --> 00:02.500\nHello, 1,500 people\n";
const SRT = "\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\nHello, 1,500 people\r\n";

const videoId = (world: OpenVodWorld): string => [...world.videos.values()].at(-1)!;

When(
  "I upload WebVTT captions for {string} and {string}",
  async function (this: OpenVodWorld, a: string, b: string) {
    for (const language of [a, b]) {
      await this.client.videos.setCaptions(videoId(this), language, { content: VTT });
    }
  },
);

When(
  "I upload captions for {string} as a SubRip file",
  async function (this: OpenVodWorld, language: string) {
    await this.client.videos.setCaptions(videoId(this), language, { content: SRT });
  },
);

Then(
  /^the video lists captions "([^"]+)"(?: and "([^"]+)")?$/,
  async function (this: OpenVodWorld, first: string, second: string | undefined) {
    const { captions } = await this.client.videos.get(videoId(this));
    assert.deepEqual(captions.map(({ label }) => label), [first, second].filter(Boolean));
  },
);

Then(
  "only a playback session can read them through the player's API",
  async function (this: OpenVodWorld) {
    const id = videoId(this);
    const session = await this.client.videos.createPlaybackSession(id, { viewerId: "u-42" });
    assert.deepEqual(session.captions.map(({ language }) => language), ["en", "vi"]);
    const url = session.captions[0]!.url;
    const response = await fetch(url);
    assert.match(response.headers.get("content-type")!, /^text\/vtt/);
    assert.equal(await response.text(), VTT);
    assert.equal((await fetch(url.replace(/token=.+$/, "token=wrong"))).status, 401);
    await this.client.playbackSessions.revoke(session.id);
    assert.equal((await fetch(url)).status, 403);
  },
);

Then("the captions are stored as WebVTT with the same times and text", async function (this: OpenVodWorld) {
  const { content } = await this.client.videos.captions(videoId(this), "en");
  assert.equal(content, "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nHello, 1,500 people\n");
});

Given(
  "a ready video {string} with captions for {string}",
  async function (this: OpenVodWorld, name: string, language: string) {
    const id = await createReadyVideo(this, name);
    await this.client.videos.setCaptions(id, language, { content: VTT });
  },
);

When("I upload corrected captions for {string}", async function (this: OpenVodWorld, language: string) {
  await this.client.videos.setCaptions(videoId(this), language, {
    content: VTT.replace("Hello", "Good morning"),
  });
});

Then(
  "the video has one set of captions for {string}, with the corrected text",
  async function (this: OpenVodWorld, language: string) {
    const { captions } = await this.client.videos.get(videoId(this));
    assert.deepEqual(captions, [{ language, label: "English" }]);
    const { content } = await this.client.videos.captions(videoId(this), language);
    assert.match(content, /Good morning/);
  },
);

When(
  /^I upload (a text without cues|a WebVTT file) as captions for "([^"]+)"$/,
  async function (this: OpenVodWorld, file: string, language: string) {
    const content = file === "a WebVTT file" ? VTT : "Hello everyone";
    await this.attempt(() => this.client.videos.setCaptions(videoId(this), language, { content }));
  },
);

Then("the captions are refused with {string}", async function (this: OpenVodWorld, code: string) {
  assert.equal(this.lastError?.code, code);
  assert.equal(this.lastError?.status, 400);
  assert.deepEqual((await this.client.videos.get(videoId(this))).captions, []);
});

When(
  "I set the chapters {string} at {int} and {string} at {int} seconds",
  async function (this: OpenVodWorld, a: string, startA: number, b: string, startB: number) {
    await this.client.videos.update(videoId(this), {
      chapters: [{ start: startA, title: a }, { start: startB, title: b }],
    });
  },
);

Then(
  "the video has the chapters {string} at {int} and {string} at {int} seconds",
  async function (this: OpenVodWorld, a: string, startA: number, b: string, startB: number) {
    const { chapters } = await this.client.videos.get(videoId(this));
    assert.deepEqual(chapters, [{ start: startA, title: a }, { start: startB, title: b }]);
  },
);

When(
  "I open {string} and choose a captions file for {string}",
  async function (this: OpenVodWorld, title: string, language: string) {
    const page = await openDashboard(this, {
      session: [...this.sessions.values()][0]!,
      path: `/videos/${this.videoId(title)}`,
    });
    await page.getByLabel("Language").fill(language);
    await page
      .getByLabel("Captions file")
      .setInputFiles({ name: "intro.srt", mimeType: "application/x-subrip", buffer: Buffer.from(SRT) });
    await page.getByTestId("captions").getByText("Tiếng Việt").waitFor();
  },
);

When(
  "I write the chapters {string} and {string}",
  async function (this: OpenVodWorld, a: string, b: string) {
    const page = this.page!;
    await page.getByLabel("Chapters").fill(`${a}\n${b}`);
    await page.getByRole("button", { name: "Save chapters" }).click();
    await page.getByText("Chapters saved").waitFor();
  },
);
