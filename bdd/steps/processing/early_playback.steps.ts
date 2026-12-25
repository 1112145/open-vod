import assert from "node:assert/strict";
import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { Given, Then, When } from "@cucumber/cucumber";
import { createWebhookSecret, enqueueJob, JOB_PRIORITIES, parseMasterKey, uuidv7 } from "@open-vod/core";
import { makeLongClip, playNatively } from "../../support/media.js";
import {
  createCleanVideo,
  findVersion,
  findVideo,
  listKeys,
  readObject,
  startPackaging,
  uploadVideo,
  waitForVersion,
} from "../../support/videos.js";
import { TEST_MASTER_KEY } from "../../support/stack.js";
import { sleep, waitFor } from "../../support/wait.js";
import { startWebhookReceiver, type WebhookReceiver } from "../../support/webhook-receiver.js";
import type { OpenVodWorld } from "../world.js";

interface EarlyWorld extends OpenVodWorld {
  earlyEvents?: WebhookReceiver;
  /** The renditions a viewer got at each moment, without repetitions. */
  offered: string[][];
  savedRendition: Buffer;
  publishedAt: Map<string, Date>;
}

const LADDER = ["360p", "480p", "720p"];

/** The renditions in the master playlist of a session, in the order of the playlist. */
async function readOffer(manifestUrl: string): Promise<string[]> {
  const res = await fetch(manifestUrl);
  assert.equal(res.status, 200);
  return [...(await res.text()).matchAll(/NAME="([^"]+)"/g)].map((match) => match[1]!);
}

const startSession = (world: OpenVodWorld) =>
  world.client.videos.createPlaybackSession(world.currentVideoId!, { viewerId: "u-42" });

async function offerToNewViewer(world: OpenVodWorld): Promise<string[]> {
  return readOffer((await startSession(world)).manifestUrl);
}

const renditionKey = (world: OpenVodWorld, name: string): string =>
  `renditions/${world.currentVideoId}/v1/${name}.mp4`;

/** When each packaged file of the current video was written. */
async function writeTimes(world: OpenVodWorld, prefix: string): Promise<Map<string, Date>> {
  const times = new Map<string, Date>();
  for (const key of await listKeys(world, "media", prefix)) {
    const head = await world
      .getS3()
      .send(new HeadObjectCommand({ Bucket: world.s3BucketMedia, Key: key }));
    times.set(key, head.LastModified!);
  }
  return times;
}

Given(
  "videos of 1 second or longer are playable early",
  { timeout: 60_000 },
  async function (this: EarlyWorld) {
    await this.recreateWorker({ EARLY_PLAYBACK_MIN_SECONDS: "1" });
  },
);

Given("early playback is turned off", { timeout: 60_000 }, async function (this: EarlyWorld) {
  await this.recreateWorker({ EARLY_PLAYBACK_MIN_SECONDS: "0" });
});

When(
  /^a 720p video of (\d+) minutes? is uploaded$/,
  { timeout: 120_000 },
  async function (this: EarlyWorld, minutes: string) {
    const { row: library } = await this.requireLibrary();
    this.earlyEvents = await startWebhookReceiver();
    this.cleanups.push(this.earlyEvents.close);
    await this.getPool().query(
      "UPDATE libraries SET webhook_url = $2, webhook_secret_wrapped = $3 WHERE id = $1",
      [
        library.id,
        this.earlyEvents.url,
        createWebhookSecret(library.id, parseMasterKey(TEST_MASTER_KEY)),
      ],
    );
    const seconds = Number(minutes) * 60;
    this.currentVideoId = await uploadVideo(
      this,
      await makeLongClip({ width: 1280, height: 720, seconds }),
    );
  },
);

Then(
  "the video becomes {string} while its version is still {string}",
  { timeout: 90_000 },
  async function (this: EarlyWorld, status: string, versionStatus: string) {
    const video = await waitFor(
      `the video to be ${status}`,
      async () => {
        const found = await this.client.videos.get(this.currentVideoId!);
        assert.notEqual(found.status, "failed");
        return found.status === status && found;
      },
      { everyMs: 100 },
    );
    assert.equal(video.latestVersion?.status, versionStatus);
    assert.equal(video.version, 1);
  },
);

Then(
  /^a viewer can play it at (.+) only$/,
  { timeout: 60_000 },
  async function (this: EarlyWorld, names: string) {
    const { manifestUrl } = await startSession(this);
    assert.deepEqual(await readOffer(manifestUrl), names.split(" and "));
    assert.ok((await playNatively(manifestUrl)) >= 50);
  },
);

Then("{string} is announced once", { timeout: 90_000 }, async function (this: EarlyWorld, event: string) {
  // Processing has to end first: that is when a second announcement would come.
  await waitForVersion(this, this.currentVideoId!);
  await sleep(2000);
  const types = this.earlyEvents!.requests.map(
    ({ body }) => (JSON.parse(body) as { type: string }).type,
  );
  assert.equal(types.filter((type) => type === event).length, 1, types.join());
});

Then(
  /^(?:when processing ends, )?new viewers get 360p, 480p and 720p$/,
  { timeout: 90_000 },
  async function (this: EarlyWorld) {
    await waitForVersion(this, this.currentVideoId!);
    assert.deepEqual(await offerToNewViewer(this), LADDER);
  },
);

Given("a video with clean 360p, 480p and 720p renditions", async function (this: EarlyWorld) {
  this.currentVideoId = await createCleanVideo(this, { renditions: LADDER, seconds: 600 });
});

When(
  "it is packaged while a viewer reloads the master playlist",
  { timeout: 120_000 },
  async function (this: EarlyWorld) {
    await startPackaging(this, this.currentVideoId!);
    await waitFor(
      "the video to play",
      async () => (await findVideo(this, this.currentVideoId!)).current_version_id,
      { everyMs: 50 },
    );
    const { manifestUrl } = await startSession(this);
    this.offered = [];
    let isDone = false;
    while (!isDone) {
      isDone = (await findVersion(this, this.currentVideoId!)).status === "ready";
      const offer = await readOffer(manifestUrl);
      if (offer.length !== this.offered.at(-1)?.length) this.offered.push(offer);
      await sleep(50);
    }
  },
);

Then("the playlist starts with 360p and only ever gains renditions", function (this: EarlyWorld) {
  assert.deepEqual(this.offered[0], ["360p"]);
  for (const offer of this.offered) assert.deepEqual(offer, LADDER.slice(0, offer.length));
  const sizes = this.offered.map((offer) => offer.length);
  assert.deepEqual(sizes, [...sizes].sort());
});

Then("it ends with 360p, 480p and 720p", function (this: EarlyWorld) {
  assert.deepEqual(this.offered.at(-1), LADDER);
});

Given("its 720p rendition cannot be read", async function (this: EarlyWorld) {
  const Key = renditionKey(this, "720p");
  this.savedRendition = (await readObject(this, "private", Key)).body;
  await this.getS3().send(new DeleteObjectCommand({ Bucket: this.s3BucketPrivate, Key }));
});

When("the video is packaged and gives up", { timeout: 90_000 }, async function (this: EarlyWorld) {
  const version = await findVersion(this, this.currentVideoId!);
  await enqueueJob(
    this.getPool(),
    await this.getBoss(),
    "package",
    {
      jobId: uuidv7(),
      videoId: this.currentVideoId,
      version: 1,
      renditions: version.clean_renditions,
      durationSeconds: version.duration_seconds,
    },
    { priority: JOB_PRIORITIES.interactive, retryLimit: 0 },
  );
  await waitForVersion(this, this.currentVideoId!, "failed");
});

Then(
  "its version is {string} and the video is {string}",
  async function (this: EarlyWorld, versionStatus: string, status: string) {
    const video = await this.client.videos.get(this.currentVideoId!);
    assert.equal(video.latestVersion?.status, versionStatus);
    assert.equal(video.status, status);
    assert.equal(video.error, null);
  },
);

When(
  "the 720p rendition is repaired and processing is retried",
  { timeout: 90_000 },
  async function (this: EarlyWorld) {
    this.publishedAt = await writeTimes(this, `videos/${this.currentVideoId}/v1/`);
    await this.getS3().send(
      new PutObjectCommand({
        Bucket: this.s3BucketPrivate,
        Key: renditionKey(this, "720p"),
        Body: this.savedRendition,
      }),
    );
    await this.client.videos.retry(this.currentVideoId!);
    await waitForVersion(this, this.currentVideoId!);
  },
);

Then(
  "the renditions that were already playable were not made again",
  async function (this: EarlyWorld) {
    const now = await writeTimes(this, `videos/${this.currentVideoId}/v1/`);
    assert.ok(this.publishedAt.size > 0);
    for (const [key, time] of this.publishedAt) assert.deepEqual(now.get(key), time, key);
  },
);

Given(
  "a playing video with 360p, 480p and 720p",
  { timeout: 90_000 },
  async function (this: EarlyWorld) {
    this.currentVideoId = await createCleanVideo(this, { renditions: LADDER, seconds: 20 });
    await startPackaging(this, this.currentVideoId);
    await waitForVersion(this, this.currentVideoId);
  },
);

When("a new 720p file of 1 minute replaces it", { timeout: 60_000 }, async function (this: EarlyWorld) {
  const clip = await makeLongClip({ width: 1280, height: 720, seconds: 60 });
  await uploadVideo(this, clip, { videoId: this.currentVideoId! });
});

Then(
  "viewers get version 1 until every rendition of version 2 is ready",
  { timeout: 120_000 },
  async function (this: EarlyWorld) {
    let sawOld = false;
    await waitFor(
      "version 2",
      async () => {
        const video = await this.client.videos.get(this.currentVideoId!);
        assert.notEqual(video.latestVersion?.status, "failed");
        assert.equal(video.status, "ready");
        assert.deepEqual(video.renditions.map(({ name }) => name), LADDER);
        sawOld ||= video.version === 1 && video.latestVersion?.status === "processing";
        return video.version === 2;
      },
      { timeoutMs: 110_000, everyMs: 100 },
    );
    assert.ok(sawOld);
  },
);

Then(
  "all its renditions are encoded together",
  { timeout: 120_000 },
  async function (this: EarlyWorld) {
    await waitFor(
      "the end of encoding",
      async () => {
        const version = await findVersion(this, this.currentVideoId!);
        assert.notEqual(version.status, "failed");
        // Nothing can be watched while the encoder works.
        if (version.clean_renditions.length === 0) assert.equal(version.renditions.length, 0);
        return version.clean_renditions.length > 0;
      },
      { timeoutMs: 110_000, everyMs: 100 },
    );
    const { clean_renditions: renditions } = await findVersion(this, this.currentVideoId!);
    assert.deepEqual(renditions.map(({ name }) => name), LADDER);
  },
);
