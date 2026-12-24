import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import {
  hostEvents,
  openHostPage,
  pressPlay,
  sendToPlayer,
  useSharedVideo,
} from "../../support/playback.js";
import type { OpenVodWorld } from "../world.js";

interface EventsWorld extends OpenVodWorld {
  eventNames: string[];
}

Given("a host page that embeds a ready video", async function (this: EventsWorld) {
  await openHostPage(this, await useSharedVideo(this, "v1", { seconds: 200 }));
});

When("the viewer plays the video to the end", async function (this: EventsWorld) {
  await pressPlay(this);
  await this.waitForPlayback("the video to play", (state) => state.time > 1);
  await sendToPlayer(this, "setCurrentTime", 197);
  await this.waitForPlayback("the video to end", (state) => state.ended);
  this.eventNames = (await hostEvents(this)).map((item) => item.event);
});

Then("the host page receives a {string} event", function (this: EventsWorld, name: string) {
  assert.equal(this.eventNames[0], name);
});

Then("then a {string} event", function (this: EventsWorld, name: string) {
  assert.equal(this.eventNames[1], name);
});

Then("{string} events while the video plays", function (this: EventsWorld, name: string) {
  const from = this.eventNames.indexOf("play");
  const between = this.eventNames.slice(from, this.eventNames.indexOf("ended"));
  assert.ok(between.filter((item) => item === name).length >= 4, between.join());
});

Then("an {string} event when the video finishes", function (this: EventsWorld, name: string) {
  assert.equal(this.eventNames.filter((item) => item === name).length, 1);
});

When(
  "the host page sends {string} with {float}",
  async function (this: EventsWorld, method: string, value: number) {
    await sendToPlayer(this, method, value);
  },
);

When("the host page sends {string}", async function (this: EventsWorld, method: string) {
  if ((await this.playbackState()).paused) await pressPlay(this);
  await this.waitForPlayback("the video to play", (state) => !state.paused);
  await sendToPlayer(this, method);
});

Then("the video jumps to {int} minutes", async function (this: EventsWorld, minutes: number) {
  await this.waitForPlayback(`${minutes} minutes`, (state) => {
    return state.time >= minutes * 60 && state.time < minutes * 60 + 3;
  });
});

Then("the video pauses", async function (this: EventsWorld) {
  await this.waitForPlayback("the video to pause", (state) => state.paused);
});

Then(
  "the video plays at {float} times normal speed",
  async function (this: EventsWorld, rate: number) {
    await this.waitForPlayback(`a speed of ${rate}`, (state) => state.rate === rate);
    if ((await this.playbackState()).paused) await pressPlay(this);
    const from = await this.waitForPlayback("the video to play", (state) => state.time > 0.2);
    const startedAt = Date.now();
    await this.page!.waitForTimeout(3000);
    const to = await this.playbackState();
    const measured = ((to.time - from.time) * 1000) / (Date.now() - startedAt);
    assert.ok(Math.abs(measured - rate) < rate * 0.2, `measured ${measured}`);
  },
);

Given(
  "the host page stores the time of the latest {string} event",
  async function (this: EventsWorld, name: string) {
    await this.page!.evaluate((event) => {
      const page = window as unknown as {
        events: { event: string; value?: { seconds: number } }[];
        progress: () => number | undefined;
      };
      page.progress = () => page.events.findLast((item) => item.event === event)?.value?.seconds;
    }, name);
  },
);

When("the viewer watches until {int} minutes", async function (this: EventsWorld, minutes: number) {
  const end = minutes * 60;
  await sendToPlayer(this, "setCurrentTime", end - 6);
  await pressPlay(this);
  await this.waitForPlayback("the end of the lesson", (state) => state.time > end - 1);
  await this.player.getByRole("button", { name: "Pause" }).first().click();
});

Then(
  "the stored progress is between {int} and {int} seconds",
  async function (this: EventsWorld, from: number, to: number) {
    const progress = await this.page!.evaluate(() =>
      (window as unknown as { progress: () => number }).progress(),
    );
    assert.ok(progress >= from && progress <= to, `${progress}`);
  },
);
