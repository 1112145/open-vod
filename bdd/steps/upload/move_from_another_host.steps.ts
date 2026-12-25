import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { After, type DataTable, Given, Then, When } from "@cucumber/cucumber";
import type { Video } from "@open-vod/sdk";
import {
  BUNNY_KEY,
  BUNNY_LIBRARY,
  type BunnyServer,
  type BunnyVideo,
  startBunny,
} from "../../support/bunny.js";
import { makeClip } from "../../support/media.js";
import { repoRoot } from "../../support/stack.js";
import { waitForVersion } from "../../support/videos.js";
import type { OpenVodWorld } from "../world.js";

interface MoveWorld extends OpenVodWorld {
  bunny?: BunnyServer;
  /** What the script wrote, or a list written by hand. */
  movingList: string;
  scriptMessages: string;
  /** What the last import printed, or why it ended. */
  importReport: string;
  mappingFile: string;
}

After(async function (this: MoveWorld) {
  await this.bunny?.close();
});

const cdnOf = (world: MoveWorld): string => `http://host.docker.internal:${world.bunny!.port}`;

async function videosByOldId(world: OpenVodWorld): Promise<Map<string, Video>> {
  const videos = new Map<string, Video>();
  for await (const video of world.client.videos.all()) videos.set(video.externalId!, video);
  return videos;
}

/** In the container of the API, as the guide says. */
async function runImportList(world: MoveWorld): Promise<void> {
  const script = "open-vod import-list - --mapping /tmp/mapping.csv; code=$?; echo ---; cat /tmp/mapping.csv; exit $code";
  const args = ["exec", "-T", "-e", `OPEN_VOD_API_KEY=${world.library.key}`, "api", "sh", "-c", script];
  const output = await world.runCompose(args, {}, world.movingList);
  [world.importReport, world.mappingFile] = output.split("---\n") as [string, string];
}

Given("a Bunny Stream library with these videos:", async function (this: MoveWorld, table: DataTable) {
  const clip = await makeClip({ width: 640, height: 360, seconds: 4 });
  this.bunny = await startBunny(table.hashes() as unknown as BunnyVideo[], clip);
});

When("I make a list of its videos with the example script", async function (this: MoveWorld) {
  const { stdout, stderr } = await promisify(execFile)(
    process.execPath,
    ["examples/migrate-from-bunny.mjs"],
    {
      cwd: repoRoot,
      env: {
        BUNNY_LIBRARY_ID: BUNNY_LIBRARY,
        BUNNY_API_KEY: BUNNY_KEY,
        BUNNY_API_URL: `http://localhost:${this.bunny!.port}`,
        BUNNY_CDN_URL: `${cdnOf(this)}/`,
      },
    },
  );
  this.movingList = stdout;
  this.scriptMessages = stderr;
});

Then("the script says that {string} has no file to fetch", function (this: MoveWorld, id: string) {
  assert.match(this.scriptMessages, new RegExp(`skipped ${id} .* no original and no MP4 file`));
  assert.doesNotMatch(this.movingList, new RegExp(id));
});

When("I import the list", async function (this: MoveWorld) {
  try {
    await runImportList(this);
  } catch (error) {
    this.importReport = (error as Error).message;
  }
});

Then(
  "{string} and {string} become ready in the collection {string}",
  async function (this: MoveWorld, first: string, second: string, name: string) {
    const collection = (await this.client.collections.list()).find((item) => item.name === name);
    assert.ok(collection, `no collection ${name}`);
    const videos = [...(await videosByOldId(this)).values()];
    assert.deepEqual(videos.map(({ title }) => title).sort(), [first, second].sort(), this.importReport);
    for (const video of videos) {
      assert.equal(video.collectionId, collection.id);
      await waitForVersion(this, video.id);
    }
  },
);

Then("{string} has its captions and chapters", async function (this: MoveWorld, title: string) {
  const video = [...(await videosByOldId(this)).values()].find((item) => item.title === title)!;
  assert.deepEqual(video.chapters, [{ start: 1, title: "Start" }]);
  assert.deepEqual(video.captions, [{ language: "en", label: "English" }]);
  assert.match((await this.client.videos.captions(video.id, "en")).content, /Hello from Bunny/);
});

Then("my site finds each video by its old ID", async function (this: MoveWorld) {
  for (const { externalId, title } of JSON.parse(this.movingList) as Record<string, string>[]) {
    const { videos } = await this.client.videos.list({ externalId: externalId! });
    assert.deepEqual(videos.map((video) => video.title), [title]);
  }
});

Then("the mapping file names the old and the new ID of each video", async function (this: MoveWorld) {
  const rows = [...(await videosByOldId(this))].map(([oldId, video]) => `${oldId},${video.id}`);
  const [header, ...lines] = this.mappingFile.trim().split("\n");
  assert.equal(header, "external_id,video_id");
  assert.deepEqual(lines.sort(), rows.sort());
});

const oldVideo = (id: string, title: string): BunnyVideo => ({ id, title, collection: "", has: "original" });
const listed = (world: MoveWorld, id: string, title: string) => ({
  externalId: id,
  title,
  url: `${cdnOf(world)}/${id}/original`,
});

Given(
  "a list with two videos, and the file of the second is missing",
  async function (this: MoveWorld) {
    const clip = await makeClip({ width: 640, height: 360, seconds: 4 });
    this.bunny = await startBunny([oldVideo("old-1", "First"), oldVideo("old-2", "Second")], clip);
    this.bunny.missing.add("/old-2/original");
    this.movingList = JSON.stringify([listed(this, "old-1", "First"), listed(this, "old-2", "Second")]);
  },
);

Given("the second video has failed", async function (this: MoveWorld) {
  const videos = await videosByOldId(this);
  await waitForVersion(this, videos.get("old-1")!.id);
  const version = await waitForVersion(this, videos.get("old-2")!.id, "failed");
  assert.equal(version.error_code, "fetch_refused");
});

When("the file is there and I import the list again", async function (this: MoveWorld) {
  this.bunny!.missing.clear();
  await runImportList(this);
});

Then("the first video is reported as already imported", function (this: MoveWorld) {
  assert.match(this.importReport, /^exists {4}old-1 /m);
  assert.match(this.importReport, /^imported {2}old-2 /m);
});

Then("the second video becomes ready", async function (this: MoveWorld) {
  await waitForVersion(this, (await videosByOldId(this)).get("old-2")!.id);
});

Then("there are still two videos", async function (this: MoveWorld) {
  assert.equal((await videosByOldId(this)).size, 2);
});

Given("a list in which two videos have the same ID", function (this: MoveWorld) {
  const video = { externalId: "old-1", title: "First", url: "https://example.com/first.mp4" };
  this.movingList = JSON.stringify([video, { ...video, title: "Second" }]);
});

Then("the import names the ID that is there twice", function (this: MoveWorld) {
  assert.match(this.importReport, /The list has "old-1" more than once/);
});

Then("no videos were created", async function (this: MoveWorld) {
  assert.equal((await videosByOldId(this)).size, 0);
});
