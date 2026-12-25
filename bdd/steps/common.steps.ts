import assert from "node:assert/strict";
import { Given, Then } from "@cucumber/cucumber";
import { createReadyVideo, findVideo, waitForVersion } from "../support/videos.js";
import { waitFor } from "../support/wait.js";
import type { OpenVodWorld } from "./world.js";

Given("a library {string}", async function (this: OpenVodWorld, name: string) {
  await this.createLibrary(name);
});

Given(
  "I am authenticated with an API key of library {string}",
  async function (this: OpenVodWorld, name: string) {
    assert.equal((await this.client.library.get()).name, name);
  },
);

Given(
  "a library that allows the origin {string}",
  async function (this: OpenVodWorld, origin: string) {
    await this.createLibrary();
    await this.allowOrigins(origin);
  },
);

Given(/^a ready video "([^"]+)"(?: in (?:that library|library "([^"]+)"))?$/, async function (
  this: OpenVodWorld,
  name: string,
  library: string | undefined,
) {
  if (library) await this.useLibrary(library);
  await createReadyVideo(this, name);
});

Then("the response status is {int}", function (this: OpenVodWorld, status: number) {
  assert.equal(this.lastError?.status ?? this.lastResponse?.status, status);
});

Then("the request fails with error {string}", function (this: OpenVodWorld, code: string) {
  assert.equal(this.lastError?.code, code, `got ${JSON.stringify(this.result)}`);
});

Then(
  /^the response has "([^":]+): ([^"]+)"$/,
  function (this: OpenVodWorld, name: string, value: string) {
    assert.equal(this.lastResponse?.headers.get(name), value);
  },
);

/** Uses what the last request answered; without one, waits for the worker to get there. */
export async function expectStatus(world: OpenVodWorld, status: string): Promise<void> {
  if (world.observedStatus !== undefined) {
    assert.equal(world.observedStatus, status);
    return;
  }
  const id = world.currentVideoId!;
  if (status === "ready") await waitForVersion(world, id);
  await waitFor(`the video status to be "${status}"`, async () => {
    return (await findVideo(world, id)).status === status;
  });
}

Then("the video status is {string}", async function (this: OpenVodWorld, status: string) {
  await expectStatus(this, status);
});

Then("the video status becomes {string}", async function (this: OpenVodWorld, status: string) {
  await expectStatus(this, status);
});

Then("the video status is still {string}", async function (this: OpenVodWorld, status: string) {
  assert.equal((await findVideo(this, this.currentVideoId!)).status, status);
});

Then(
  "the video status is {string} with error {string}",
  async function (this: OpenVodWorld, status: string, code: string) {
    await expectStatus(this, status);
    assert.equal((await findVideo(this, this.currentVideoId!)).error_code, code);
  },
);

Then("the error code is {string}", async function (this: OpenVodWorld, code: string) {
  const video = await this.client.videos.get(this.currentVideoId!);
  assert.equal(video.error?.code, code);
  assert.ok(video.error.message.length > 10, "the error has a message people can read");
});
