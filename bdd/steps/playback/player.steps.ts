import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import {
  openHostPage,
  pressPlay,
  sendToPlayer,
  useSharedVideo,
} from "../../support/playback.js";
import { waitForPreviews } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

/**
 * The segments the player asked for since the viewer's choice. A fast computer loads the whole
 * video within a second, so this reads the browser's own record instead of waiting and counting.
 */
function segmentsSinceChoice(world: OpenVodWorld): Promise<string[]> {
  return world.player.locator("video").evaluate(() => {
    const choice = performance.getEntriesByName("viewer-choice").at(-1)!;
    return performance
      .getEntriesByType("resource")
      .filter((entry) => entry.startTime > choice.startTime && entry.name.endsWith(".ts"))
      .map((entry) => entry.name);
  });
}

Given(
  "a viewer is watching a ready video with renditions 360p, 720p and 1080p",
  async function (this: OpenVodWorld) {
    const id = await useSharedVideo(this, "v1", {
      seconds: 300,
      renditions: ["360p", "720p", "1080p"],
    });
    await openHostPage(this, id);
    await pressPlay(this);
    await this.waitForPlayback("the video to play", (state) => state.time > 0.5);
  },
);

When("the viewer opens the quality menu", async function (this: OpenVodWorld) {
  await this.player.getByRole("button", { name: "Quality" }).click();
});

Then(
  "the menu shows {string}, {string}, {string} and {string}",
  async function (this: OpenVodWorld, a: string, b: string, c: string, d: string) {
    const items = await this.player.getByRole("menuitemradio").filter({ visible: true }).allInnerTexts();
    assert.deepEqual(items.map((item) => item.trim()), [a, b, c, d]);
  },
);

Then("{string} is selected", async function (this: OpenVodWorld, name: string) {
  const item = this.player.getByRole("menuitemradio", { name });
  assert.equal(await item.getAttribute("aria-checked"), "true");
});

When("the viewer chooses {string}", async function (this: OpenVodWorld, name: string) {
  const item = this.player.getByRole("menuitemradio", { name });
  // Runs before the player's own listener, which starts to load at once.
  await item.evaluate((element) =>
    element.addEventListener("click", () => performance.mark("viewer-choice"), { capture: true }),
  );
  await item.click();
});

Then("the player only loads 720p segments", async function (this: OpenVodWorld) {
  const segments = await waitFor("more segments", async () => {
    const loaded = await segmentsSinceChoice(this);
    return loaded.length >= 4 && loaded;
  });
  assert.deepEqual(segments.filter((url) => !url.includes("/720p/")), []);
  // Far beyond the part that keeps its quality so that the picture does not stop.
  await sendToPlayer(this, "setCurrentTime", 150);
  await this.waitForPlayback("the 720p picture", (state) => state.width === 1280);
});

When("the viewer sets the speed to {float}", async function (this: OpenVodWorld, rate: number) {
  await this.player.getByRole("button", { name: "Speed" }).click();
  await this.player.getByRole("menuitemradio", { name: `${rate}x`, exact: true }).click();
});

Given(
  "the viewer stopped the video at {int} minutes {int} seconds",
  async function (this: OpenVodWorld, minutes: number, seconds: number) {
    const position = minutes * 60 + seconds;
    await sendToPlayer(this, "setCurrentTime", position - 1);
    await this.waitForPlayback("that moment", (state) => state.time >= position && state.width > 0);
    await this.player.getByRole("button", { name: "Pause" }).first().click();
    await this.waitForPlayback("the video to stop", (state) => state.paused);
  },
);

When("the same viewer opens the same video again", async function (this: OpenVodWorld) {
  await openHostPage(this, this.videoId("v1"));
  await pressPlay(this);
});

When(
  "the host page embeds the video with a start time of {int} seconds",
  async function (this: OpenVodWorld, seconds: number) {
    await openHostPage(this, this.videoId("v1"), { params: { start: String(seconds) } });
    await pressPlay(this);
  },
);

Then(
  /^playback starts at (\d+) minutes?(?: (\d+) seconds)?$/,
  async function (this: OpenVodWorld, minutes: string, seconds: string | undefined) {
    const expected = Number(minutes) * 60 + Number(seconds ?? 0);
    const { time } = await this.waitForPlayback(
      "the video to play",
      (state) => !state.paused && state.width > 0 && state.time > 0,
    );
    assert.ok(time >= expected - 0.5 && time < expected + 4, `started at ${time}`);
  },
);

When(/^the viewer presses Space(?: again)?$/, async function (this: OpenVodWorld) {
  await this.page!.keyboard.press("Space");
});

When(
  "the host page embeds the video with language {string}",
  async function (this: OpenVodWorld, lang: string) {
    await openHostPage(this, this.videoId("v1"), { params: { lang } });
  },
);

Then("the player interface is in {word}", async function (this: OpenVodWorld, language: string) {
  const words = { Vietnamese: ["Phát", "Tốc độ"], English: ["Play", "Speed"] }[language]!;
  for (const name of words) {
    await this.player.getByRole("button", { name, exact: true }).first().waitFor();
  }
});

Given(
  "a viewer is watching a ready video of {int} minutes with seek previews",
  async function (this: OpenVodWorld, minutes: number) {
    const id = await useSharedVideo(this, "v1", {
      seconds: minutes * 60,
      renditions: ["360p", "720p", "1080p"],
    });
    await waitForPreviews(this, id);
    await openHostPage(this, id);
    await pressPlay(this);
    await this.waitForPlayback("the video to play", (state) => state.time > 0.5);
  },
);

When(
  "the viewer points at {int} minute {int} seconds on the seek bar",
  async function (this: OpenVodWorld, minutes: number, seconds: number) {
    const slider = this.player.getByRole("slider", { name: "Seek" });
    const { width, height } = (await slider.boundingBox())!;
    const duration = Number(await slider.getAttribute("max"));
    const share = (minutes * 60 + seconds + 0.5) / duration;
    // Playwright does not count the border of the frame, which is 2 pixels wide.
    await slider.hover({ position: { x: width * share + 2, y: height / 2 } });
  },
);

Then(
  "the player shows the time {string} and the picture of that moment",
  async function (this: OpenVodWorld, time: string) {
    const preview = this.player.locator(".preview");
    await preview.getByText(time, { exact: true }).waitFor();
    const picture = preview.locator(".preview-picture");
    await picture.waitFor();
    const [minutes, seconds] = time.split(":").map(Number);
    const tile = Math.floor((minutes! * 60 + seconds!) / 10);
    const { image, position } = await picture.evaluate((element) => {
      const style = getComputedStyle(element);
      return { image: /url\("(.+)"\)/.exec(style.backgroundImage)![1]!, position: style.backgroundPosition };
    });
    assert.equal(position, `${tile === 0 ? 0 : -160 * tile}px 0px`);
    assert.match(image, /\/previews-v1\/sheet_000\.jpg$/);
    assert.equal((await fetch(image)).status, 200);
  },
);
