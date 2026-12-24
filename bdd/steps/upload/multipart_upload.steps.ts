import assert from "node:assert/strict";
import {
  DeleteObjectCommand,
  GetBucketCorsCommand,
  HeadObjectCommand,
  ListPartsCommand,
} from "@aws-sdk/client-s3";
import { Given, Then, When } from "@cucumber/cucumber";
import { MAINTENANCE_QUEUE, type UploadRow } from "@open-vod/core";
import type { PartUrl, Upload } from "@open-vod/sdk";
import { putParts, range } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const PART = 16 * MIB;

interface UploadWorld extends OpenVodWorld {
  upload: Upload;
  urls: PartUrl[];
  uploadedParts: { partNumber: number; etag: string }[];
  exposedEtag: string | null;
}

async function openUpload(world: UploadWorld, fileSize: number, title = "Upload"): Promise<void> {
  const video = await world.client.videos.create({ title });
  world.currentVideoId = video.id;
  const upload = await world.attempt(() =>
    world.client.uploads.open(video.id, { filename: "video.mp4", fileSize, contentType: "video/mp4" }),
  );
  if (upload) world.upload = upload;
}

async function findUpload(world: UploadWorld): Promise<UploadRow> {
  const res = await world
    .getPool()
    .query<UploadRow>("SELECT * FROM uploads WHERE id = $1", [world.upload.id]);
  return res.rows[0]!;
}

When("I create a video titled {string}", async function (this: UploadWorld, title: string) {
  const video = await this.client.videos.create({ title });
  this.currentVideoId = video.id;
  this.videos.set(title, video.id);
});

When(
  "I open an upload for that video with a {float} GiB file {string} of type {string}",
  async function (this: UploadWorld, size: number, filename: string, contentType: string) {
    this.upload = await this.client.uploads.open(this.currentVideoId!, {
      filename,
      contentType,
      fileSize: Math.round(size * GIB),
    });
  },
);

Then(
  "the upload has an upload ID and a part size of {int} MiB",
  function (this: UploadWorld, size: number) {
    assert.ok(this.upload.id);
    assert.equal(this.upload.partSize, size * MIB);
  },
);

Then("the source object key is inside the private bucket", async function (this: UploadWorld) {
  const row = await findUpload(this);
  // Storage only lists the parts of an upload in the bucket that upload was opened in.
  await this.getS3().send(
    new ListPartsCommand({
      Bucket: this.s3BucketPrivate,
      Key: row.object_key,
      UploadId: row.s3_upload_id,
    }),
  );
});

Given("the maximum upload size is {int} GiB", async function (this: UploadWorld, size: number) {
  if (size !== 500) await this.startInstance({ MAX_UPLOAD_SIZE: `${size}GiB` });
});

When(
  /^I open an upload for a file of (\d+) (MiB|GiB)$/,
  async function (this: UploadWorld, size: string, unit: string) {
    await openUpload(this, Number(size) * (unit === "GiB" ? GIB : MIB));
  },
);

Then("the part size is {int} MiB", function (this: UploadWorld, size: number) {
  assert.equal(this.upload.partSize, size * MIB);
});

Then("the upload needs at most {int} parts", function (this: UploadWorld, limit: number) {
  assert.ok(this.upload.partCount <= limit);
  assert.ok(this.upload.partCount * this.upload.partSize >= this.upload.fileSize);
});

Given("an open upload of {int} parts", async function (this: UploadWorld, count: number) {
  await openUpload(this, count * PART);
  assert.equal(this.upload.partCount, count);
});

Given("an open upload", async function (this: UploadWorld) {
  await openUpload(this, PART);
});

When(
  "I request presigned URLs for parts {int} to {int}",
  async function (this: UploadWorld, from: number, to: number) {
    this.urls = await this.client.uploads.signParts(this.upload.id, range(from, to));
  },
);

Then(
  "I receive one URL for each of parts {int} to {int}",
  function (this: UploadWorld, from: number, to: number) {
    assert.deepEqual(this.urls.map((part) => part.partNumber), range(from, to));
    assert.equal(new Set(this.urls.map((part) => part.url)).size, to - from + 1);
  },
);

Then("each URL expires after 1 hour", function (this: UploadWorld) {
  for (const { url, expiresAt } of this.urls) {
    assert.equal(new URL(url).searchParams.get("X-Amz-Expires"), "3600");
    assert.ok(Math.abs(Date.parse(expiresAt) - Date.now() - 3_600_000) < 60_000);
  }
});

Given(
  "presigned URLs for parts {int} to {int}",
  async function (this: UploadWorld, from: number, to: number) {
    await openUpload(this, to * PART);
    this.urls = await this.client.uploads.signParts(this.upload.id, range(from, to));
  },
);

When("the browser uploads each part to its URL", async function (this: UploadWorld) {
  this.uploadedParts = [];
  for (const { partNumber, url } of this.urls) {
    const res = await fetch(url, { method: "PUT", body: new Uint8Array(PART) });
    this.uploadedParts.push({ partNumber, etag: res.headers.get("etag") ?? "" });
  }
});

Then("storage returns an ETag for each part", function (this: UploadWorld) {
  for (const { etag } of this.uploadedParts) assert.match(etag, /^"[0-9a-f]+"$/);
});

Then("the API receives none of the uploaded bytes", async function (this: UploadWorld) {
  for (const { url } of this.urls) {
    assert.equal(new URL(url).origin, new URL(this.s3Endpoint).origin);
    assert.notEqual(new URL(url).origin, new URL(this.apiUrl).origin);
  }
  const { parts } = await this.client.uploads.get(this.upload.id);
  assert.deepEqual(parts?.map((part) => part.size), this.urls.map(() => PART));
});

Given(
  "the private bucket allows PUT requests from the dashboard origin",
  async function (this: UploadWorld) {
    const res = await this.getS3().send(new GetBucketCorsCommand({ Bucket: this.s3BucketPrivate }));
    assert.ok(
      res.CORSRules?.some(
        (rule) =>
          rule.AllowedOrigins?.includes(new URL(this.dashboardUrl).origin) &&
          rule.AllowedMethods?.includes("PUT"),
      ),
      JSON.stringify(res.CORSRules),
    );
  },
);

When("the dashboard uploads a part", async function (this: UploadWorld) {
  await openUpload(this, MIB);
  const [part] = await this.client.uploads.signParts(this.upload.id, [1]);
  const page = await this.openPage();
  await page.goto(this.dashboardUrl);
  this.exposedEtag = await page.evaluate(
    async ([url, size]) => {
      const res = await fetch(url, { method: "PUT", body: new Uint8Array(size) });
      return res.headers.get("ETag");
    },
    [part!.url, MIB] as const,
  );
});

Then("the browser can read the {string} response header", function (this: UploadWorld, name: string) {
  assert.equal(name, "ETag");
  assert.match(this.exposedEtag ?? "", /^"[0-9a-f]+"$/);
});

Given("all {int} parts of an upload are in storage", async function (this: UploadWorld, count: number) {
  await openUpload(this, count * PART);
  this.uploadedParts = await putParts(this, this.upload, range(1, count));
});

When(
  "I complete the upload with every part number and its ETag",
  async function (this: UploadWorld) {
    const video = await this.client.uploads.complete(this.upload.id, { parts: this.uploadedParts });
    this.observedStatus = video.status;
    const { object_key: key } = await findUpload(this);
    this.cleanups.push(async () => {
      // More than a gigabyte, so do not leave it to the end of the run.
      await this.getS3().send(new DeleteObjectCommand({ Bucket: this.s3BucketPrivate, Key: key }));
    });
  },
);

Then("the source file exists in the private bucket", async function (this: UploadWorld) {
  const { object_key: key } = await findUpload(this);
  const head = await this.getS3().send(
    new HeadObjectCommand({ Bucket: this.s3BucketPrivate, Key: key }),
  );
  assert.equal(head.ContentLength, this.upload.fileSize);
});

Then("a {string} job is queued for the video", async function (this: UploadWorld, queue: string) {
  const res = await this.getPool().query(
    "SELECT 1 FROM jobs WHERE video_id = $1 AND queue = $2 AND pg_boss_job_id IS NOT NULL",
    [this.currentVideoId, queue],
  );
  assert.equal(res.rowCount, 1);
});

Given(
  "an open upload of {int} parts where parts {int} to {int} are in storage",
  async function (this: UploadWorld, count: number, from: number, to: number) {
    await openUpload(this, count * PART);
    this.uploadedParts = await putParts(this, this.upload, range(from, to));
  },
);

When("I ask for the state of the upload", async function (this: UploadWorld) {
  this.upload = await this.client.uploads.get(this.upload.id);
});

Then(
  "the response lists parts {int} to {int} with their ETags",
  function (this: UploadWorld, from: number, to: number) {
    assert.deepEqual(this.upload.parts?.map((part) => part.partNumber), range(from, to));
    assert.deepEqual(
      this.upload.parts?.map((part) => part.etag.replaceAll('"', "")),
      this.uploadedParts.map((part) => part.etag.replaceAll('"', "")),
    );
  },
);

Then(
  "only parts {int} to {int} remain to be uploaded",
  function (this: UploadWorld, from: number, to: number) {
    assert.deepEqual(this.upload.remainingPartNumbers, range(from, to));
  },
);

Given(
  "an open upload of {int} parts where part {int} was never uploaded",
  async function (this: UploadWorld, count: number, missing: number) {
    await openUpload(this, count * PART);
    await putParts(this, this.upload, range(1, count).filter((part) => part !== missing));
  },
);

When("I complete the upload", async function (this: UploadWorld) {
  await this.attempt(() => this.client.uploads.complete(this.upload.id));
});

When("I abort the upload", async function (this: UploadWorld) {
  await this.client.uploads.abort(this.upload.id);
});

Then(
  "the multipart upload no longer exists in storage",
  async function (this: UploadWorld) {
    const row = await findUpload(this);
    await assert.rejects(
      this.getS3().send(
        new ListPartsCommand({
          Bucket: this.s3BucketPrivate,
          Key: row.object_key,
          UploadId: row.s3_upload_id,
        }),
      ),
      { name: "NoSuchUpload" },
    );
  },
);

Given(
  "an open upload with no activity for {int} days",
  async function (this: UploadWorld, days: number) {
    await openUpload(this, PART);
    await this.getPool().query(
      "UPDATE uploads SET last_activity_at = now() - make_interval(days => $2) WHERE id = $1",
      [this.upload.id, days],
    );
  },
);

When("the cleanup job runs", async function (this: UploadWorld) {
  await runMaintenanceJob(this);
});

When("the purge job runs", async function (this: OpenVodWorld) {
  await runMaintenanceJob(this);
});

/** Both are parts of the housekeeping job that the worker runs every ten minutes. */
async function runMaintenanceJob(world: OpenVodWorld): Promise<void> {
  const boss = await world.getBoss();
  // At most one can be waiting, so this may have to wait for a scheduled one first.
  const id = await waitFor("the maintenance queue", () => boss.send(MAINTENANCE_QUEUE, {}));
  await waitFor("the maintenance job", async () => {
    const [job] = await boss.findJobs(MAINTENANCE_QUEUE, { id });
    assert.notEqual(job?.state, "failed");
    return job?.state === "completed";
  });
}
