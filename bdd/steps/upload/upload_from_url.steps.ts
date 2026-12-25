import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { openDashboard } from "../../support/accounts.js";
import { type FileSite, startFileSite } from "../../support/file-site.js";
import { makeClip } from "../../support/media.js";
import { listKeys, waitForVersion } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

interface ImportWorld extends OpenVodWorld {
  fileSite?: FileSite;
  address: string;
}

const MODES: Record<string, FileSite["mode"]> = {
  "offers a video file behind a redirect": "ok",
  "closes the connection after half of the file": "breaks",
  "no longer has the file": "missing",
  "shows a web page instead": "page",
};

After(async function (this: ImportWorld) {
  await this.fileSite?.close();
});

Given(
  /^a site that (offers a video file behind a redirect|closes the connection after half of the file|no longer has the file|shows a web page instead|is in a private network)$/,
  async function (this: ImportWorld, answers: string) {
    if (answers === "is in a private network") {
      this.address = "http://10.11.12.13/lesson.mp4";
      return;
    }
    const clip = await makeClip({ width: 640, height: 360, seconds: 10 });
    this.fileSite = await startFileSite(clip, MODES[answers]!);
    this.address = this.fileSite.url;
  },
);

async function importFrom(world: OpenVodWorld, url: string): Promise<void> {
  await world.createLibrary();
  const video = await world.client.videos.create({ title: "Lesson one" });
  world.videos.set("Lesson one", video.id);
  await world.attempt(() => world.client.videos.importFrom(video.id, { url }));
}

When(
  "I create a video and give the address of that file",
  async function (this: ImportWorld) {
    await importFrom(this, this.address);
    assert.equal(this.lastError, undefined);
  },
);

When(
  "I create a video and give the address {string}",
  async function (this: ImportWorld, url: string) {
    await importFrom(this, url);
  },
);

Then("the video becomes ready", async function (this: ImportWorld) {
  await waitForVersion(this, this.videoId("Lesson one"));
});

Then("its source is in the private bucket", async function (this: ImportWorld) {
  const id = this.videoId("Lesson one");
  const [key, ...others] = await listKeys(this, "private", `sources/${id}/`);
  assert.ok(key);
  assert.deepEqual(others, []);
  const res = await this.getPool().query<{ size: string; type: string }>(
    `SELECT source_size_bytes AS size, source_content_type AS type FROM video_versions
     WHERE video_id = $1 AND source_key = $2`,
    [id, key],
  );
  assert.deepEqual([Number(res.rows[0]?.size), res.rows[0]?.type], [this.fileSite!.size, "video/mp4"]);
});

Then("the address is no longer stored", async function (this: ImportWorld) {
  const res = await this.getPool().query<{ source_url: string | null }>(
    "SELECT source_url FROM video_versions WHERE video_id = $1",
    [this.videoId("Lesson one")],
  );
  assert.deepEqual(res.rows, [{ source_url: null }]);
});

Then("the site sent no byte twice", function (this: ImportWorld) {
  assert.equal(this.fileSite!.sent, this.fileSite!.size);
});

Then("the video fails with error {string}", async function (this: ImportWorld, code: string) {
  await waitFor("the video to fail", async () => {
    const { status, error } = await this.client.videos.get(this.videoId("Lesson one"));
    assert.notEqual(status, "ready");
    if (status !== "failed") return false;
    assert.equal(error?.code, code, error?.message);
    return true;
  });
});

When(
  "the site has the file again and I try processing again",
  async function (this: ImportWorld) {
    this.fileSite!.mode = "ok";
    await this.client.videos.retry(this.videoId("Lesson one"));
  },
);

When("I add its address in the dashboard", async function (this: ImportWorld) {
  const page = await openDashboard(this, { session: [...this.sessions.values()][0]! });
  await page.getByRole("button", { name: "Add from an address" }).click();
  await page.getByLabel("Address", { exact: true }).fill(this.address.replace("/latest", "/files/Lesson%20one.mp4"));
  assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "Lesson one");
  await page.getByRole("button", { name: "Add video" }).click();
});

Then("the video appears in the list and becomes ready", async function (this: ImportWorld) {
  const row = this.page!.getByTestId("video-row").filter({ hasText: "Lesson one" }).first();
  await row.locator('[data-status="ready"]').waitFor({ timeout: 60_000 });
});
