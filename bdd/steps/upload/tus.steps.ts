import assert from "node:assert/strict";
import { type ClientRequest, request } from "node:http";
import { readFile } from "node:fs/promises";
import { After, Given, Then, When } from "@cucumber/cucumber";
import type { UploadRow } from "@open-vod/core";
import { type HttpRequest, Upload } from "tus-js-client";
import { makeClip } from "../../support/media.js";
import { findVersion, listKeys, readObject, waitForVersion } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

const MIB = 1024 ** 2;
const RECEIVED = 1000;
const FILE_SIZE = 5000;

interface TusWorld extends OpenVodWorld {
  file: Buffer;
  uploadUrl: string;
  answer: Response;
  /** Upload-Offset of each PATCH the client sent. */
  offsets: number[];
  offsetBefore: number;
  slowRequest?: ClientRequest;
}

After(function (this: TusWorld) {
  this.slowRequest?.destroy();
});

/** A clip with an empty box at its end, so that it is a video of any size. */
async function videoFile(size?: number): Promise<Buffer> {
  const clip = await readFile(await makeClip({ width: 640, height: 360, seconds: 5 }));
  if (!size) return clip;
  const box = Buffer.alloc(size - clip.length);
  box.writeUInt32BE(box.length, 0);
  box.write("free", 4);
  return Buffer.concat([clip, box]);
}

const encode = (metadata: Record<string, string>): string =>
  Object.entries(metadata)
    .map(([name, value]) => `${name} ${Buffer.from(value).toString("base64")}`)
    .join(",");

const headersOf = (world: TusWorld, key = world.library.key): Record<string, string> => ({
  Authorization: `Bearer ${key}`,
  "Tus-Resumable": "1.0.0",
});

async function createUpload(world: TusWorld, size: number): Promise<void> {
  const res = await fetch(`${world.apiUrl}/tus`, {
    method: "POST",
    headers: {
      ...headersOf(world),
      "Upload-Length": String(size),
      "Upload-Metadata": encode({ filename: "lesson.mp4", title: "Lesson one" }),
    },
  });
  assert.equal(res.status, 201, await res.text());
  world.uploadUrl = res.headers.get("location")!;
  world.videos.set("Lesson one", res.headers.get("open-vod-video")!);
}

const patch = (
  world: TusWorld,
  offset: number,
  size: number,
  { key, type = "application/offset+octet-stream" }: { key?: string; type?: string } = {},
): Promise<Response> =>
  fetch(world.uploadUrl, {
    method: "PATCH",
    headers: {
      ...headersOf(world, key),
      "Upload-Offset": String(offset),
      "Content-Type": type,
    },
    body: Buffer.alloc(size, 1),
  });

/** Sends the beginning of a body that never ends. */
function startPatch(world: TusWorld, offset: number, announced: number, body: Buffer): Promise<void> {
  const req = request(world.uploadUrl, {
    method: "PATCH",
    headers: {
      ...headersOf(world),
      "Upload-Offset": String(offset),
      "Content-Type": "application/offset+octet-stream",
      "Content-Length": String(announced),
    },
  });
  req.on("error", () => undefined);
  world.slowRequest = req;
  return new Promise((done) => req.write(body, () => done()));
}

const askOffset = async (world: TusWorld): Promise<Response> =>
  fetch(world.uploadUrl, { method: "HEAD", headers: headersOf(world) });

async function findUpload(world: TusWorld): Promise<UploadRow> {
  const id = world.uploadUrl.split("/").at(-1);
  const res = await world
    .getPool()
    .query<UploadRow>("SELECT * FROM uploads WHERE id = $1", [id]);
  return res.rows[0]!;
}

/** Uploads with the official client. */
async function runClient(
  world: TusWorld,
  options: { chunkSize?: number; uploadUrl?: string; metadata?: Record<string, string> },
): Promise<void> {
  world.offsets = [];
  await new Promise<void>((resolve, reject) => {
    const upload = new Upload(world.file, {
      endpoint: `${world.apiUrl}/tus`,
      headers: { Authorization: `Bearer ${world.library.key}` },
      retryDelays: null,
      onBeforeRequest: (req: HttpRequest) => {
        if (req.getMethod() === "PATCH") world.offsets.push(Number(req.getHeader("Upload-Offset")));
      },
      onAfterResponse: (_req, res) => {
        const id = res.getHeader("Open-Vod-Video");
        if (id) world.videos.set("Lesson one", id);
      },
      onError: reject,
      onSuccess: () => resolve(),
      ...options,
    });
    upload.start();
  });
}

Given(
  "a video file and a TUS client with an API key",
  async function (this: TusWorld) {
    await this.createLibrary();
    await this.startInstance({ TUS_ENABLED: "true" });
    this.file = await videoFile();
  },
);

When(
  "the client uploads the file in pieces of {int} KB as {string}",
  async function (this: TusWorld, size: number, title: string) {
    await runClient(this, {
      chunkSize: size * 1000,
      metadata: { filename: "lesson.mp4", filetype: "video/mp4", title },
    });
    assert.ok(this.offsets.length > 2);
  },
);

Then("the video {string} becomes ready", async function (this: TusWorld, title: string) {
  const id = this.videoId("Lesson one");
  await waitForVersion(this, id);
  assert.equal((await this.client.videos.get(id)).title, title);
});

Then("its source has the same bytes as the file", async function (this: TusWorld) {
  const id = this.videoId("Lesson one");
  const key = (await waitForVersion(this, id)).source_key!;
  assert.deepEqual(await listKeys(this, "private", `sources/${id}/`), [key]);
  const { body } = await readObject(this, "private", key);
  assert.ok(body.equals(this.file));
});

Given("an upload that broke off in the middle", async function (this: TusWorld) {
  // More than one part of 16 MiB, so whole parts and the beginning of the next one are kept.
  this.file = await videoFile(36 * MIB);
  await createUpload(this, this.file.length);
  await startPatch(this, 0, this.file.length, this.file.subarray(0, 20 * MIB));
  // Wait until a whole part is stored, then cut the connection.
  await waitFor("the first bytes", async () => (await findUpload(this)).locked_until !== null);
  await new Promise((done) => setTimeout(done, 1500));
  this.slowRequest!.destroy();
  await waitFor("the end of the request", async () => (await findUpload(this)).locked_until === null);
  this.offsetBefore = Number((await askOffset(this)).headers.get("upload-offset"));
});

When("another client continues it", async function (this: TusWorld) {
  await runClient(this, { uploadUrl: this.uploadUrl });
});

Then("it starts at the byte where the first one stopped", function (this: TusWorld) {
  assert.equal(this.offsetBefore, 20 * MIB);
  assert.deepEqual(this.offsets, [this.offsetBefore]);
});

Given("a video without a file", async function (this: TusWorld) {
  const { id } = await this.client.videos.create({ title: "Lesson two" });
  this.videos.set("Lesson two", id);
});

When("the client uploads the file for that video", async function (this: TusWorld) {
  await runClient(this, {
    metadata: { filename: "lesson.mp4", videoId: this.videoId("Lesson two") },
  });
});

Then("that video becomes ready and no other video exists", async function (this: TusWorld) {
  const id = this.videoId("Lesson two");
  await waitForVersion(this, id);
  const res = await this.getPool().query<{ id: string }>(
    "SELECT id FROM videos WHERE library_id = $1",
    [this.library.row.id],
  );
  assert.deepEqual(res.rows, [{ id }]);
});

Given("an open TUS upload that has received 1000 bytes", async function (this: TusWorld) {
  await this.createLibrary();
  await this.startInstance({ TUS_ENABLED: "true" });
  await createUpload(this, FILE_SIZE);
  const res = await patch(this, 0, RECEIVED);
  assert.equal(res.status, 204, await res.text());
  assert.equal(res.headers.get("upload-offset"), String(RECEIVED));
});

When("a client sends bytes for another position", async function (this: TusWorld) {
  this.answer = await patch(this, RECEIVED + 500, 100);
});

When("a client sends more bytes than the file has", async function (this: TusWorld) {
  this.answer = await patch(this, RECEIVED, FILE_SIZE);
});

When("a client sends bytes with another content type", async function (this: TusWorld) {
  this.answer = await patch(this, RECEIVED, 100, { type: "video/mp4" });
});

When("a client sends bytes with another API key", async function (this: TusWorld) {
  const mine = this.library;
  const { key } = await this.createLibrary("Other");
  this.library = mine;
  this.answer = await patch(this, RECEIVED, 100, { key });
});

Then(
  "the answer is {int} and the upload still has 1000 bytes",
  async function (this: TusWorld, status: number) {
    assert.equal(this.answer.status, status, await this.answer.text());
    assert.equal((await askOffset(this)).headers.get("upload-offset"), String(RECEIVED));
  },
);

Given("a client that is sending more", async function (this: TusWorld) {
  await startPatch(this, RECEIVED, 2000, Buffer.alloc(10));
  await waitFor("the request", async () => (await findUpload(this)).locked_until !== null);
});

When("another client sends bytes for the same position", async function (this: TusWorld) {
  this.answer = await patch(this, RECEIVED, 100);
});

Then("the answer is {int}", async function (this: TusWorld, status: number) {
  assert.equal(this.answer.status, status, await this.answer.text());
});

When("the client ends it", async function (this: TusWorld) {
  const res = await fetch(this.uploadUrl, { method: "DELETE", headers: headersOf(this) });
  assert.equal(res.status, 204);
});

Then("nothing of it is left in storage", async function (this: TusWorld) {
  const id = this.videoId("Lesson one");
  assert.deepEqual(await listKeys(this, "private", `sources/${id}/`), []);
  assert.equal(await findVersion(this, id), undefined);
});

Then("asking for its position answers {int}", async function (this: TusWorld, status: number) {
  assert.equal((await askOffset(this)).status, status);
});

Given("an instance without TUS_ENABLED", async function (this: TusWorld) {
  await this.createLibrary();
});

When("a client asks what the TUS endpoint can do", async function (this: TusWorld) {
  this.answer = await fetch(`${this.apiUrl}/tus`, { method: "OPTIONS", headers: headersOf(this) });
});
