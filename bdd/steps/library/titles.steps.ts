import assert from "node:assert/strict";
import { Then, When } from "@cucumber/cucumber";
import { openHostPage } from "../../support/playback.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

const videoId = (world: OpenVodWorld): string => [...world.videos.values()].at(-1)!;

When(
  "I set its title for {string} to {string}",
  async function (this: OpenVodWorld, language: string, title: string) {
    await this.attempt(() => this.client.videos.update(videoId(this), { titles: { [language]: title } }));
  },
);

Then(
  "the video has the title {string} for {string}",
  async function (this: OpenVodWorld, title: string, language: string) {
    assert.deepEqual((await this.client.videos.get(videoId(this))).titles, { [language]: title });
  },
);

Then("the usual title is still {string}", async function (this: OpenVodWorld, title: string) {
  assert.equal((await this.client.videos.get(videoId(this))).title, title);
});

Then("a search for {string} finds nothing", async function (this: OpenVodWorld, q: string) {
  assert.deepEqual((await this.client.videos.list({ q })).videos, []);
});

Then("the title is refused with {string}", async function (this: OpenVodWorld, code: string) {
  assert.equal(this.lastError?.code, code);
  assert.deepEqual((await this.client.videos.get(videoId(this))).titles, {});
});

When("a viewer opens it with the language {string}", async function (this: OpenVodWorld, lang: string) {
  await this.allowOrigins(this.pageOrigin);
  await openHostPage(this, videoId(this), { params: { lang } });
});

Then("the page of the player is called {string}", async function (this: OpenVodWorld, title: string) {
  const frame = await (await this.page!.locator("#player-frame").elementHandle())!.contentFrame();
  await waitFor(`the title ${title}`, async () => (await frame!.title()) === title);
});
