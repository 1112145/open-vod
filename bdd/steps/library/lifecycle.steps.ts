import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { Given, Then, When } from "@cucumber/cucumber";
import { enqueueJob, JOB_PRIORITIES, uuidv7 } from "@open-vod/core";
import type { Upload, Video } from "@open-vod/sdk";
import { makeClip, makeMedia } from "../../support/media.js";
import {
  createCleanVideo,
  createReadyVideo,
  findVersion,
  findVideo,
  putParts,
  startPackaging,
  uploadVideo,
  waitForVersion,
} from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

interface LifecycleWorld extends OpenVodWorld {
  upload: Upload;
  sourcePath: string;
  polled: Video;
}

const smallUpload = { filename: "a.mp4", fileSize: 1000, contentType: "video/mp4" };

/** A version whose source is in storage and whose first job has not been queued yet. */
async function createUploadedVideo(world: LifecycleWorld): Promise<string> {
  const { id } = await world.client.videos.create({ title: "Uploaded" });
  const key = `sources/${id}/original.mp4`;
  const path = await makeClip({ width: 320, height: 180, seconds: 2 });
  await world.getS3().send(
    new PutObjectCommand({ Bucket: world.s3BucketPrivate, Key: key, Body: await readFile(path) }),
  );
  await world.getPool().query(
    `INSERT INTO video_versions (id, library_id, video_id, version, status, source_key)
     VALUES ($1, $2, $3, 1, 'uploaded', $4)`,
    [uuidv7(), world.library.row.id, id, key],
  );
  await world
    .getPool()
    .query("UPDATE videos SET status = 'uploaded', latest_version_number = 1 WHERE id = $1", [id]);
  return id;
}

Given("a video with status {string}", async function (this: LifecycleWorld, status: string) {
  await this.requireLibrary();
  const make: Record<string, () => Promise<string>> = {
    created: async () => (await this.client.videos.create({ title: "Created" })).id,
    uploading: async () => {
      const { id } = await this.client.videos.create({ title: "Uploading" });
      this.upload = await this.client.uploads.open(id, smallUpload);
      return id;
    },
    uploaded: () => createUploadedVideo(this),
    processing: () => createCleanVideo(this, { seconds: 10 }),
    ready: () => createReadyVideo(this, "Ready", { seconds: 10 }),
    failed: async () => {
      const id = await uploadVideo(
        this,
        await makeMedia("tone.mp3", ["-f", "lavfi", "-i", "sine=duration=2"]),
      );
      await waitForVersion(this, id, "failed");
      return id;
    },
  };
  this.currentVideoId = await make[status]!();
  assert.equal((await findVideo(this, this.currentVideoId)).status, status);
});

When("an upload is opened", async function (this: LifecycleWorld) {
  await this.client.uploads.open(this.currentVideoId!, smallUpload);
});

When("the upload is completed", async function (this: LifecycleWorld) {
  await putParts(this, this.upload, [1]);
  this.observedStatus = (await this.client.uploads.complete(this.upload.id)).status;
});

When("the upload is aborted", async function (this: LifecycleWorld) {
  await this.client.uploads.abort(this.upload.id);
});

When("the probe job starts", async function (this: LifecycleWorld) {
  const { source_key: sourceKey } = await findVersion(this, this.currentVideoId!);
  await enqueueJob(this.getPool(), await this.getBoss(), "probe", {
    jobId: uuidv7(),
    videoId: this.currentVideoId,
    version: 1,
    sourceKey,
    chainTranscode: false,
  });
});

When("the finalize job succeeds", async function (this: LifecycleWorld) {
  await startPackaging(this, this.currentVideoId!);
});

When("a job fails after its last retry", async function (this: LifecycleWorld) {
  await enqueueJob(
    this.getPool(),
    await this.getBoss(),
    "package",
    {
      jobId: uuidv7(),
      videoId: this.currentVideoId,
      version: 1,
      renditions: [{ name: "360p", key: "renditions/lost.mp4", width: 640, height: 360, frameRate: 30 }],
    },
    { priority: JOB_PRIORITIES.interactive, retryLimit: 1, retryDelay: 1 },
  );
});

When("an admin retries processing", async function (this: LifecycleWorld) {
  this.observedStatus = (await this.client.videos.retry(this.currentVideoId!)).status;
});

When("the video is deleted", async function (this: LifecycleWorld) {
  await this.client.videos.remove(this.currentVideoId!);
  this.observedStatus = "deleted";
  assert.equal((await findVideo(this, this.currentVideoId!)).status, "deleted");
});

Given("a source file with no video stream", async function (this: LifecycleWorld) {
  this.sourcePath = await makeMedia("tone.mp3", ["-f", "lavfi", "-i", "sine=duration=2"]);
});

When("the video is processed", async function (this: LifecycleWorld) {
  this.currentVideoId ??= await uploadVideo(this, this.sourcePath);
  await waitFor("processing to end", async () =>
    ["ready", "failed"].includes((await findVersion(this, this.currentVideoId!)).status),
  );
});

Given("a video that is being transcoded", async function (this: LifecycleWorld) {
  const id = await uploadVideo(this, await makeClip({ width: 1920, height: 1080, seconds: 20 }));
  this.currentVideoId = id;
  await waitFor("the transcode job to report progress", async () => {
    const res = await this.getPool().query(
      "SELECT 1 FROM jobs WHERE video_id = $1 AND queue = 'transcode' AND status = 'active' AND progress > 0",
      [id],
    );
    return res.rowCount === 1;
  });
});

When("I get the video", async function (this: LifecycleWorld) {
  this.polled = await this.client.videos.get(this.currentVideoId!);
});

Then(
  "the response includes a progress percentage between 0 and 100",
  function (this: LifecycleWorld) {
    assert.equal(this.polled.status, "processing");
    assert.ok(this.polled.progress > 0 && this.polled.progress < 100, `${this.polled.progress}`);
  },
);
