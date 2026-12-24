import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { openHostPage, pressPlay } from "../../support/playback.js";
import { createCleanVideo, createReadyVideo } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

interface EmbedWorld extends OpenVodWorld {
  openPageWithPlayer: () => Promise<void>;
  tokenIssuedAt: number;
}

Given(
  "a page on {string} with this iframe:",
  function (this: EmbedWorld, origin: string, iframe: string) {
    const src = /src="([^"]+)"/.exec(iframe)![1]!;
    assert.equal(src, "https://player.example.com/embed/{library}/v1?token={token}");
    this.openPageWithPlayer = () =>
      openHostPage(this, this.videoId("v1"), {
        origin,
        // The same snippet, with the address of the player that is under test.
        html: iframe.replace(src, "{src}").replace("<iframe", '<iframe id="player-frame"'),
      });
  },
);

Given(
  "a page on {string} that embeds video {string} with a valid token",
  function (this: EmbedWorld, origin: string, name: string) {
    this.openPageWithPlayer = () => openHostPage(this, this.videoId(name), { origin });
  },
);

When("a viewer opens the page and presses play", async function (this: EmbedWorld) {
  await this.openPageWithPlayer();
  await pressPlay(this);
});

When("a viewer opens the page", async function (this: EmbedWorld) {
  await this.openPageWithPlayer();
});

Then("the video plays", async function (this: EmbedWorld) {
  const { time } = await this.waitForPlayback(
    "the video to play",
    (state) => !state.paused && state.width > 0 && state.time > 0,
  );
  await this.waitForPlayback("the video to move on", (state) => state.time > time + 1);
});

Then("the browser refuses to show the player", async function (this: EmbedWorld) {
  await this.page!.waitForTimeout(2000);
  const frame = this.page!.frames().find((item) => item !== this.page!.mainFrame());
  assert.ok(!frame || !frame.url().startsWith(this.playerUrl), frame?.url());
  assert.equal(await this.player.locator("video").count().catch(() => 0), 0);
});

Given(
  "a video {string} with status {string} in that library",
  async function (this: EmbedWorld, name: string, status: string) {
    assert.equal(status, "processing");
    this.videos.set(name, await createCleanVideo(this, { title: name, seconds: 10 }));
    assert.equal((await this.getVideo(name)).status, status);
  },
);

When("a viewer opens the embed of video {string}", async function (this: EmbedWorld, name: string) {
  await openHostPage(this, this.videoId(name));
});

Then("the player says the video is being processed", async function (this: EmbedWorld) {
  await this.player.getByText("This video is being processed").waitFor();
});

Given(
  "a viewer is watching video {string} with a token that expires in {int} seconds",
  async function (this: EmbedWorld, name: string, seconds: number) {
    if (!this.videos.has(name)) await createReadyVideo(this, name);
    const id = this.videoId(name);
    this.tokenIssuedAt = Date.now();
    await openHostPage(this, id, { token: this.signToken(id, { expiresIn: seconds }) });
    await pressPlay(this);
    await this.waitForPlayback("the video to play", (state) => state.time > 0);
  },
);

When("the player asks the host page for a new token", async function (this: EmbedWorld) {
  await waitFor("the player to ask for a token", async () => this.tokenRequests > 0, {
    timeoutMs: 30_000,
  });
});

When("the host page answers with a fresh token", async function (this: EmbedWorld) {
  await waitFor("the session to be extended", async () => {
    const res = await this.getPool().query(
      `SELECT 1 FROM playback_sessions
       WHERE video_id = $1 AND expires_at > now() + interval '30 minutes'`,
      [this.videoId("v1")],
    );
    return res.rowCount === 1;
  });
});

Then("playback continues without interruption", async function (this: EmbedWorld) {
  const before = await this.playbackState();
  const startedAt = Date.now();
  // Until well after the first token has expired.
  await this.page!.waitForTimeout(Math.max(0, this.tokenIssuedAt + 34_000 - Date.now()));
  const after = await this.playbackState();
  const watched = after.time - before.time;
  const elapsed = (Date.now() - startedAt) / 1000;
  assert.ok(!after.paused);
  assert.ok(Math.abs(elapsed - watched) < 1.5, `${watched} s of video in ${elapsed} s`);
});
