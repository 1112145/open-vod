import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import {
  openHostPage,
  pressPlay,
  sendToPlayer,
  useSharedVideo,
} from "../../support/playback.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

interface PlayerWorld extends OpenVodWorld {
  segments: string[];
}

Given(
  "a viewer is watching a ready video with renditions 360p, 720p and 1080p",
  async function (this: PlayerWorld) {
    const id = await useSharedVideo(this, "v1", {
      seconds: 300,
      renditions: ["360p", "720p", "1080p"],
    });
    const page = await this.openPage();
    this.segments = [];
    page.on("request", (request) => {
      if (request.url().endsWith(".ts")) this.segments.push(request.url());
    });
    await openHostPage(this, id);
    await pressPlay(this);
    await this.waitForPlayback("the video to play", (state) => state.time > 0.5);
  },
);

When("the viewer opens the quality menu", async function (this: PlayerWorld) {
  await this.player.getByRole("button", { name: "Quality" }).click();
});

Then(
  "the menu shows {string}, {string}, {string} and {string}",
  async function (this: PlayerWorld, a: string, b: string, c: string, d: string) {
    const items = await this.player.getByRole("menuitemradio").filter({ visible: true }).allInnerTexts();
    assert.deepEqual(items.map((item) => item.trim()), [a, b, c, d]);
  },
);

Then("{string} is selected", async function (this: PlayerWorld, name: string) {
  const item = this.player.getByRole("menuitemradio", { name });
  assert.equal(await item.getAttribute("aria-checked"), "true");
});

When("the viewer chooses {string}", async function (this: PlayerWorld, name: string) {
  await this.player.getByRole("menuitemradio", { name }).click();
  // Requests that were already on their way do not count.
  await this.page!.waitForTimeout(1000);
  this.segments.length = 0;
  await sendToPlayer(this, "setCurrentTime", 150);
});

Then("the player only loads 720p segments", async function (this: PlayerWorld) {
  await waitFor("more segments", async () => this.segments.length >= 4);
  assert.deepEqual(this.segments.filter((url) => !url.includes("/720p/")), []);
  await this.waitForPlayback("the 720p picture", (state) => state.width === 1280);
});

When("the viewer sets the speed to {float}", async function (this: PlayerWorld, rate: number) {
  await this.player.getByRole("button", { name: "Speed" }).click();
  await this.player.getByRole("menuitemradio", { name: `${rate}x`, exact: true }).click();
});

Given(
  "the viewer stopped the video at {int} minutes {int} seconds",
  async function (this: PlayerWorld, minutes: number, seconds: number) {
    const position = minutes * 60 + seconds;
    await sendToPlayer(this, "setCurrentTime", position - 1);
    await this.waitForPlayback("that moment", (state) => state.time >= position && state.width > 0);
    await this.player.getByRole("button", { name: "Pause" }).first().click();
    await this.waitForPlayback("the video to stop", (state) => state.paused);
  },
);

When("the same viewer opens the same video again", async function (this: PlayerWorld) {
  await openHostPage(this, this.videoId("v1"));
  await pressPlay(this);
});

When(
  "the host page embeds the video with a start time of {int} seconds",
  async function (this: PlayerWorld, seconds: number) {
    await openHostPage(this, this.videoId("v1"), { params: { start: String(seconds) } });
    await pressPlay(this);
  },
);

Then(
  /^playback starts at (\d+) minutes?(?: (\d+) seconds)?$/,
  async function (this: PlayerWorld, minutes: string, seconds: string | undefined) {
    const expected = Number(minutes) * 60 + Number(seconds ?? 0);
    const { time } = await this.waitForPlayback(
      "the video to play",
      (state) => !state.paused && state.width > 0 && state.time > 0,
    );
    assert.ok(time >= expected - 0.5 && time < expected + 4, `started at ${time}`);
  },
);

When(/^the viewer presses Space(?: again)?$/, async function (this: PlayerWorld) {
  await this.page!.keyboard.press("Space");
});

When(
  "the host page embeds the video with language {string}",
  async function (this: PlayerWorld, lang: string) {
    await openHostPage(this, this.videoId("v1"), { params: { lang } });
  },
);

Then("the player interface is in {word}", async function (this: PlayerWorld, language: string) {
  const words = { Vietnamese: ["Phát", "Tốc độ"], English: ["Play", "Speed"] }[language]!;
  for (const name of words) {
    await this.player.getByRole("button", { name, exact: true }).first().waitFor();
  }
});
