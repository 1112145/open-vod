import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { openHostPage, pressPlay, useSharedVideo } from "../../support/playback.js";
import type { OpenVodWorld } from "../world.js";

interface WatermarkWorld extends OpenVodWorld {
  positions: Set<string>;
}

Given(
  "an embed token for video {string} with watermark {string}",
  async function (this: WatermarkWorld, name: string, watermark: string) {
    const id = await useSharedVideo(this, name, { seconds: 60 });
    this.embedToken = this.signToken(id, { watermark });
  },
);

async function play(world: WatermarkWorld, name: string, params = {}): Promise<void> {
  await openHostPage(world, world.videoId(name), { token: world.embedToken!, params });
  await pressPlay(world);
  await world.waitForPlayback("the video to play", (state) => state.time > 0.5);
}

When("the viewer plays video {string}", async function (this: WatermarkWorld, name: string) {
  await play(this, name);
});

When(
  "the viewer opens the embed URL with an extra parameter {string}",
  async function (this: WatermarkWorld, parameter: string) {
    await play(this, "v1", Object.fromEntries(new URLSearchParams(parameter)));
  },
);

Then("{string} is shown over the video", async function (this: WatermarkWorld, text: string) {
  const watermark = this.player.getByTestId("watermark");
  assert.equal(await watermark.innerText(), text);
  const [mark, video] = [await watermark.boundingBox(), await this.player.locator("video").boundingBox()];
  assert.ok(mark && video && mark.width > 0);
  assert.ok(mark.x >= video.x && mark.x + mark.width <= video.x + video.width);
  assert.ok(mark.y >= video.y && mark.y + mark.height <= video.y + video.height);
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
