import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import type { VideoPage } from "@open-vod/sdk";
import { makeClip } from "../../support/media.js";
import {
  createReadyVideo,
  findVersion,
  listKeys,
  uploadVideo,
  waitForVersion,
} from "../../support/videos.js";
import type { OpenVodWorld } from "../world.js";

interface VideosWorld extends OpenVodWorld {
  page_: VideoPage;
  embedCode: string;
  playedVersions: { during: number; status: string };
}

const titles = (world: VideosWorld): string[] => world.page_.videos.map((video) => video.title);

/** The version a viewer gets who presses play now. */
async function playableVersion(world: OpenVodWorld, videoId: string): Promise<number> {
  return (await world.client.videos.createPlaybackSession(videoId, { viewerId: "u-42" })).version;
}

Given(
  "videos {string}, {string} and {string} created in that order",
  async function (this: VideosWorld, a: string, b: string, c: string) {
    for (const title of [a, b, c]) {
      this.videos.set(title, (await this.client.videos.create({ title })).id);
    }
  },
);

When("I list the videos", async function (this: VideosWorld) {
  this.page_ = await this.client.videos.list();
});

Then(
  "the videos are returned in the order {string}, {string}, {string}",
  function (this: VideosWorld, a: string, b: string, c: string) {
    assert.deepEqual(titles(this), [a, b, c]);
  },
);

Given(
  "a {string} video {string} and a {string} video {string}",
  async function (this: VideosWorld, status1: string, title1: string, status2: string, title2: string) {
    for (const [status, title] of [[status1, title1], [status2, title2]] as const) {
      const { id } = await this.client.videos.create({ title });
      await this.getPool().query("UPDATE videos SET status = $2 WHERE id = $1", [id, status]);
    }
  },
);

When("I list videos with status {string}", async function (this: VideosWorld, status: "failed") {
  this.page_ = await this.client.videos.list({ status });
});

Then("only {string} is returned", function (this: VideosWorld, title: string) {
  assert.deepEqual(titles(this), [title]);
});

Given("a video titled {string}", async function (this: VideosWorld, title: string) {
  await this.client.videos.create({ title });
  await this.client.videos.create({ title: "Something else" });
});

When("I search for {string}", async function (this: VideosWorld, q: string) {
  this.page_ = await this.client.videos.list({ q });
});

Then("the results include {string}", function (this: VideosWorld, title: string) {
  assert.deepEqual(titles(this), [title]);
});

async function rememberVideo(world: VideosWorld, name: string): Promise<void> {
  world.currentVideoId = await createReadyVideo(world, name, { seconds: 10 });
  world.embedCode = (await world.getVideo(name)).embed.html;
}

Given("a ready video titled {string}", async function (this: VideosWorld, title: string) {
  await rememberVideo(this, title);
});

When("I rename it to {string}", async function (this: VideosWorld, title: string) {
  await this.client.videos.update(this.currentVideoId!, { title });
});

Then("its title is {string}", async function (this: VideosWorld, title: string) {
  assert.equal((await this.client.videos.get(this.currentVideoId!)).title, title);
});

Then(/^(?:its|the) embed code is unchanged$/, async function (this: VideosWorld) {
  assert.equal((await this.client.videos.get(this.currentVideoId!)).embed.html, this.embedCode);
});

Given("a ready video at version 1", async function (this: VideosWorld) {
  await rememberVideo(this, "Versioned");
  assert.equal(await playableVersion(this, this.currentVideoId!), 1);
});

When("I upload a new source file for it", async function (this: VideosWorld) {
  await uploadVideo(this, await makeClip({ width: 640, height: 360, seconds: 4 }), {
    videoId: this.currentVideoId!,
  });
  // Asked at once, while the new version still has to go through every stage.
  this.playedVersions = {
    during: await playableVersion(this, this.currentVideoId!),
    status: (await findVersion(this, this.currentVideoId!)).status,
  };
});

Then("version {int} is processed", async function (this: VideosWorld, version: number) {
  assert.equal((await waitForVersion(this, this.currentVideoId!)).version, version);
});

Then(
  "viewers keep getting version {int} until version {int} is {string}",
  function (this: VideosWorld, old: number, _new: number, _status: string) {
    assert.notEqual(this.playedVersions.status, "ready");
    assert.equal(this.playedVersions.during, old);
  },
);

Then(
  "viewers get version {int} once it is {string}",
  async function (this: VideosWorld, version: number, _status: string) {
    assert.equal(await playableVersion(this, this.currentVideoId!), version);
  },
);

When("I delete {string}", async function (this: VideosWorld, name: string) {
  await this.client.videos.remove(this.videoId(name));
});

Then("{string} is not returned by the API", async function (this: VideosWorld, name: string) {
  assert.deepEqual((await this.client.videos.list()).videos, []);
  await assert.rejects(this.getVideo(name), { status: 404, code: "video_not_found" });
});

Then(
  "new playback sessions for {string} are refused",
  async function (this: VideosWorld, name: string) {
    await assert.rejects(playableVersion(this, this.videoId(name)), { code: "video_not_found" });
  },
);

const prefixes = (id: string) =>
  [
    ["private", `sources/${id}/`],
    ["private", `renditions/${id}/`],
    ["media", `videos/${id}/`],
    ["media", `images/${id}/`],
  ] as const;

Then("its files are still in storage", async function (this: VideosWorld) {
  const [id] = this.videos.values();
  assert.ok((await listKeys(this, "media", `videos/${id}/`)).length > 0);
  assert.ok((await listKeys(this, "private", `renditions/${id}/`)).length > 0);
});

Given("a video deleted {int} days ago", async function (this: VideosWorld, days: number) {
  const id = await uploadVideo(this, await makeClip({ width: 320, height: 180, seconds: 2 }));
  await waitForVersion(this, id);
  await this.client.videos.remove(id);
  await this.getPool().query(
    "UPDATE videos SET deleted_at = now() - make_interval(days => $2) WHERE id = $1",
    [id, days],
  );
  this.currentVideoId = id;
  for (const [bucket, prefix] of prefixes(id).slice(0, 3)) {
    assert.ok((await listKeys(this, bucket, prefix)).length > 0, prefix);
  }
});

Then(
  "its source, clean renditions and encrypted segments are removed from storage",
  async function (this: VideosWorld) {
    for (const [bucket, prefix] of prefixes(this.currentVideoId!)) {
      assert.deepEqual(await listKeys(this, bucket, prefix), []);
    }
  },
);
