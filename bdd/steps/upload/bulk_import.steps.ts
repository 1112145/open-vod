import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { After, Given, Then, When } from "@cucumber/cucumber";
import type { Video } from "@open-vod/sdk";
import { makeClip } from "../../support/media.js";
import type { OpenVodWorld } from "../world.js";

interface ImportWorld extends OpenVodWorld {
  /** Parent of the folder the scenario names. */
  importRoot?: string;
  importedBefore: string[];
  /** Paths of the videos inside the folder. */
  sources: string[];
}

After(async function (this: ImportWorld) {
  if (this.importRoot) await rm(this.importRoot, { recursive: true });
});

/** Every file has other bytes and another length, as real courses do. */
async function writeFolder(world: ImportWorld, folder: string, files: string[]): Promise<string> {
  world.importRoot ??= await mkdtemp(join(tmpdir(), "open-vod-import-"));
  world.sources = files.filter((file) => file.endsWith(".mp4"));
  for (const [index, file] of files.entries()) {
    const path = join(world.importRoot, folder, file);
    await mkdir(dirname(path), { recursive: true });
    if (file.endsWith(".mp4")) {
      await copyFile(await makeClip({ width: 320, height: 180, seconds: 2 + index, fps: 10 }), path);
    } else await writeFile(path, "%PDF-1.7 not a video");
  }
  return join(world.importRoot, folder);
}

async function runImport(
  world: ImportWorld,
  folder: string,
  args: string[] = [],
  stopWhen?: (output: string) => boolean,
): Promise<void> {
  await world.runCli(["import", join(world.importRoot!, folder), ...args], {
    env: { OPEN_VOD_API_URL: world.apiUrl, OPEN_VOD_API_KEY: world.library.key },
    ...(stopWhen ? { stopWhen } : {}),
  });
}

async function listVideos(world: OpenVodWorld): Promise<Video[]> {
  const videos: Video[] = [];
  for await (const video of world.client.videos.all()) videos.push(video);
  return videos;
}

function assertImported(world: OpenVodWorld): void {
  assert.equal(world.cliResult?.code, 0, `${world.cliResult?.stdout}\n${world.cliResult?.stderr}`);
}

const linesOf = (world: OpenVodWorld, kind: string): string[] =>
  world.cliResult!.stdout.split("\n").filter((line) => line.startsWith(kind));

Given(
  "the CLI is authenticated with an API key of library {string}",
  function (this: ImportWorld, name: string) {
    assert.equal(this.library.row.name, name);
  },
);

Given(
  "a folder {string} with 3 MP4 files and 1 PDF file",
  async function (this: ImportWorld, folder: string) {
    await writeFolder(this, folder, ["01 Welcome.mp4", "02 Basics.mp4", "03 Exam.mp4", "guide.pdf"]);
  },
);

Given(
  "a folder {string} with sub-folders {string} and {string}",
  async function (this: ImportWorld, folder: string, first: string, second: string) {
    await writeFolder(this, folder, [`${first}/a.mp4`, `${first}/b.mp4`, `${second}/c.mp4`]);
  },
);

When(
  /^I import the folder "([^"]+)"(?: into library "[^"]+"| again)?$/,
  async function (this: ImportWorld, folder: string) {
    await runImport(this, folder);
    assertImported(this);
  },
);

When(
  "I import the folder {string} with collections taken from sub-folders",
  async function (this: ImportWorld, folder: string) {
    await runImport(this, folder, ["--collections"]);
    assertImported(this);
  },
);

Then(
  "{int} videos are created in library {string}",
  async function (this: ImportWorld, count: number, name: string) {
    assert.equal(this.library.row.name, name);
    assert.equal((await listVideos(this)).length, count);
  },
);

Then(
  "each video is titled after its file name without the extension",
  async function (this: ImportWorld) {
    assert.deepEqual(
      (await listVideos(this)).map((video) => video.title).sort(),
      this.sources.map((path) => basename(path, ".mp4")).sort(),
    );
  },
);

Then("the PDF file is reported as skipped", function (this: ImportWorld) {
  assert.deepEqual(linesOf(this, "skipped"), ["skipped   guide.pdf (not a video)"]);
});

Then(
  "the collections {string} and {string} exist",
  async function (this: ImportWorld, first: string, second: string) {
    const collections = await this.client.collections.list();
    assert.deepEqual(collections.map((item) => item.name).sort(), [first, second].sort());
  },
);

Then(
  "each video is in the collection named after its sub-folder",
  async function (this: ImportWorld) {
    const names = new Map(
      (await this.client.collections.list()).map((item) => [item.id, item.name]),
    );
    const videos = await listVideos(this);
    assert.deepEqual(
      videos.map((video) => `${names.get(video.collectionId ?? "")}/${video.title}.mp4`).sort(),
      [...this.sources].sort(),
    );
  },
);

Given("the folder {string} was already imported", async function (this: ImportWorld, folder: string) {
  await writeFolder(this, folder, ["one.mp4", "two.mp4", "three.mp4"]);
  await runImport(this, folder);
  assertImported(this);
  this.importedBefore = (await listVideos(this)).map((video) => video.id).sort();
});

Then("no new videos are created", async function (this: ImportWorld) {
  assert.deepEqual((await listVideos(this)).map((video) => video.id).sort(), this.importedBefore);
});

Then("every file is reported as already imported", function (this: ImportWorld) {
  assert.equal(linesOf(this, "exists").length, this.sources.length);
  assert.deepEqual(linesOf(this, "imported"), []);
});

When(
  "I import the folder {string} and ask for a mapping file",
  async function (this: ImportWorld, folder: string) {
    await writeFolder(this, folder, ["one.mp4", "Module 1/two, with a comma.mp4"]);
    await runImport(this, folder, ["--mapping", join(this.importRoot!, "map.json")]);
    assertImported(this);
  },
);

Then(
  "the mapping file lists each source path with its new video ID",
  async function (this: ImportWorld) {
    const mapping = await readFile(join(this.importRoot!, "map.json"), "utf8");
    const videos = await listVideos(this);
    assert.equal(videos.length, this.sources.length);
    for (const path of this.sources) {
      const video = videos.find((item) => item.title === basename(path, ".mp4"))!;
      const entry = (JSON.parse(mapping) as Record<string, string>[]).find((item) =>
        Object.values(item).includes(path),
      );
      assert.ok(entry && Object.values(entry).includes(video.id), `${path} in ${mapping}`);
    }
  },
);

Given(
  "an import of {string} stopped after 2 of 3 files",
  async function (this: ImportWorld, folder: string) {
    await writeFolder(this, folder, ["one.mp4", "two.mp4", "three.mp4"]);
    await runImport(
      this,
      folder,
      ["--parallel", "1"],
      (output) => output.split("\n").filter((line) => line.startsWith("imported")).length >= 2,
    );
    assert.notEqual(this.cliResult?.code, 0);
    assert.equal(linesOf(this, "imported").length, 2);
  },
);

Then("only the remaining file is uploaded", async function (this: ImportWorld) {
  assert.equal(linesOf(this, "exists").length, 2);
  assert.equal(linesOf(this, "imported").length, 1);
  assert.equal((await listVideos(this)).length, 3);
});
