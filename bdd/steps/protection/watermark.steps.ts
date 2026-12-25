import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { openHostPage, pressPlay, useSharedVideo } from "../../support/playback.js";
import type { OpenVodWorld } from "../world.js";

interface WatermarkWorld extends OpenVodWorld {
  watermark: string;
  positions: Set<string>;
}

Given(
  "an embed token for video {string} with watermark {string}",
  async function (this: WatermarkWorld, name: string, watermark: string) {
    const id = await useSharedVideo(this, name, { seconds: 60 });
    this.watermark = watermark;
    this.embedToken = this.signToken(id, { watermark });
  },
);

async function play(world: WatermarkWorld, name: string, params = {}): Promise<void> {
  await openHostPage(world, world.videoId(name), { token: world.embedToken!, params });
  await pressPlay(world);
  await world.waitForPlayback("the video to play", (state) => state.time > 0.5);
}

When(
  /^the viewer (?:plays|is playing) video "([^"]+)"$/,
  async function (this: WatermarkWorld, name: string) {
    await play(this, name);
  },
);

When(
  "the viewer opens the embed URL with an extra parameter {string}",
  async function (this: WatermarkWorld, parameter: string) {
    await play(this, "v1", Object.fromEntries(new URLSearchParams(parameter)));
  },
);

/** Whether a viewer can read this text over the video. */
function isShown(world: WatermarkWorld, text: string): Promise<boolean> {
  return world.player.locator("#player").evaluate((player, expected) => {
    const element = player.querySelector<HTMLElement>("[data-testid=watermark]");
    if (element?.innerText !== expected) return false;
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const mark = element.getBoundingClientRect();
    const video = player.querySelector("video")!.getBoundingClientRect();
    return (
      mark.width > 0 &&
      mark.left >= video.left &&
      mark.right <= video.right &&
      mark.top >= video.top &&
      mark.bottom <= video.bottom
    );
  }, text);
}

Then("{string} is shown over the video", async function (this: WatermarkWorld, text: string) {
  assert.ok(await isShown(this, text));
});

Then("{string} is not shown", async function (this: WatermarkWorld, text: string) {
  assert.equal(await this.player.getByText(text).count(), 0);
});

When(
  "the viewer plays video {string} for {int} seconds",
  async function (this: WatermarkWorld, name: string, seconds: number) {
    await play(this, name);
    this.positions = new Set();
    const watermark = this.player.getByTestId("watermark");
    for (const until = Date.now() + seconds * 1000; Date.now() < until; ) {
      const style = await watermark.evaluate((element) => {
        const { left, top } = (element as HTMLElement).style;
        return `${left} ${top}`;
      });
      this.positions.add(style);
      await this.page!.waitForTimeout(500);
    }
  },
);

Then(
  "the watermark has been shown in at least {int} different positions",
  function (this: WatermarkWorld, count: number) {
    assert.ok(this.positions.size >= count, [...this.positions].join("; "));
  },
);

/** What somebody can do to the watermark with the browser's developer tools. */
const CHANGES: Record<string, (element: HTMLElement) => void> = {
  removed: (element) => element.remove(),
  hidden: (element) => void (element.style.display = "none"),
  "made transparent": (element) => void (element.style.opacity = "0"),
  emptied: (element) => void (element.textContent = ""),
  "moved away": (element) => void (element.style.left = "-100%"),
};

When(
  /^the watermark element is (.+) with the browser's developer tools$/,
  async function (this: WatermarkWorld, change: string) {
    await this.player.getByTestId("watermark").evaluate(CHANGES[change]! as never);
  },
);

When("a rule that hides the watermark is added to the page's styles", async function (this: WatermarkWorld) {
  await this.player.locator("#player").evaluate(() => {
    document.styleSheets[0]!.insertRule(`#player [data-testid=watermark] {
      display: none !important; visibility: hidden !important; opacity: 0 !important;
      clip-path: circle(0) !important; filter: opacity(0) !important; scale: 0 !important;
    }`);
  });
});

Then("the watermark is shown again within 1 second", async function (this: WatermarkWorld) {
  await this.page!.waitForTimeout(1_000);
  assert.ok(await isShown(this, this.watermark));
});

Then("the watermark is still shown", async function (this: WatermarkWorld) {
  assert.ok(await isShown(this, this.watermark));
});
