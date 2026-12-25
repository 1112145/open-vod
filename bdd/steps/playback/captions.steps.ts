import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { openHostPage, pressPlay, useSharedVideo } from "../../support/playback.js";
import type { OpenVodWorld } from "../world.js";

const captions = (text: string): string => `WEBVTT\n\n00:00.000 --> 04:00.000\n${text}\n`;

const watch = async (world: OpenVodWorld): Promise<void> => {
  await openHostPage(world, world.currentVideoId!);
  await pressPlay(world);
  await world.waitForPlayback("the video to play", (state) => state.time > 0.5);
};

const chooseCaptions = async (world: OpenVodWorld, label: string): Promise<void> => {
  await world.player.getByRole("button", { name: "Captions" }).click();
  await world.player.getByRole("menuitemradio", { name: label }).click();
};

Given(
  "a ready video with captions in English and Vietnamese and two chapters",
  async function (this: OpenVodWorld) {
    const id = await useSharedVideo(this, "v1", {
      seconds: 300,
      renditions: ["360p", "720p", "1080p"],
    });
    await this.client.videos.setCaptions(id, "en", {
      content: captions('<i>Hello</i> everyone<img src="x" onerror="window.hacked = true">'),
    });
    await this.client.videos.setCaptions(id, "vi", { content: captions("Xin chào các bạn") });
    await this.client.videos.update(id, {
      chapters: [{ start: 0, title: "Welcome" }, { start: 120, title: "Practice" }],
    });
  },
);

Given("a viewer is watching it", async function (this: OpenVodWorld) {
  await watch(this);
});

Then("no captions are shown", async function (this: OpenVodWorld) {
  await this.player.getByRole("button", { name: "Captions" }).waitFor();
  assert.equal(await this.player.locator(".captions").isVisible(), false);
});

When("the viewer chooses the captions {string}", async function (this: OpenVodWorld, label: string) {
  await chooseCaptions(this, label);
});

Then("the player shows the caption {string}", async function (this: OpenVodWorld, text: string) {
  await this.player.locator(".captions").getByText(text, { exact: true }).waitFor();
});

Given(
  "a viewer has chosen the captions {string} before",
  async function (this: OpenVodWorld, label: string) {
    await watch(this);
    await chooseCaptions(this, label);
    await this.player.locator(".captions p").waitFor();
  },
);

When("the viewer opens the video again", async function (this: OpenVodWorld) {
  await watch(this);
});

Then("the caption keeps its text but none of its markup", async function (this: OpenVodWorld) {
  const line = this.player.locator(".captions p");
  await line.waitFor();
  assert.equal(await line.innerText(), "Hello everyone");
  assert.equal(await line.locator("img").count(), 0);
  assert.equal(await line.evaluate(() => "hacked" in window), false);
});

Then("the seek bar is divided where {string} begins", async function (this: OpenVodWorld, title: string) {
  const { chapters, durationSeconds } = await this.client.videos.get(this.currentVideoId!);
  const { start } = chapters.find((chapter) => chapter.title === title)!;
  const marks = this.player.locator(".chapter-marks span");
  assert.equal(await marks.count(), 1);
  const left = await marks.evaluate((mark) => Number.parseFloat((mark as HTMLElement).style.left));
  assert.ok(Math.abs(left - (start / durationSeconds!) * 100) < 0.5, `${left}%`);
});

Then("the player names the chapter {string}", async function (this: OpenVodWorld, title: string) {
  await this.player.locator(".preview").getByText(title, { exact: true }).waitFor();
});
