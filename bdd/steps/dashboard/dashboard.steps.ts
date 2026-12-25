import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { openDashboard } from "../../support/accounts.js";
import { dropVideoFile, videoRow } from "../../support/dashboard.js";
import { makeClip } from "../../support/media.js";
import { uploadVideo } from "../../support/videos.js";
import type { OpenVodWorld } from "../world.js";

const session = (world: OpenVodWorld) => [...world.sessions.values()][0]!;

When("I drop a video file on the upload area", async function (this: OpenVodWorld) {
  const page = await openDashboard(this, { session: session(this) });
  const area = page.getByTestId("upload-area");
  await area.waitFor();
  // Storage on the same computer is too fast to see anything, so hold the parts back for a while.
  await page.route(`${this.s3Endpoint}/**`, async (route) => {
    if (route.request().method() === "PUT") await new Promise((done) => setTimeout(done, 3000));
    await route.continue();
  });
  await dropVideoFile(area, "Lesson one.mp4");
});

Then("I see the upload progress", async function (this: OpenVodWorld) {
  const progress = videoRow(this, "Lesson one").getByRole("progressbar");
  await progress.waitFor();
  assert.match((await progress.getAttribute("aria-valuenow")) ?? "", /^\d+$/);
});

Then(
  "the video appears in the list with status {string}",
  async function (this: OpenVodWorld, status: string) {
    await videoRow(this, "Lesson one").locator(`[data-status="${status}"]`).waitFor();
    // And it arrives: the list follows it without a reload.
    await videoRow(this, "Lesson one").locator('[data-status="ready"]').waitFor({ timeout: 60_000 });
  },
);

Given("a video is being processed", async function (this: OpenVodWorld) {
  await uploadVideo(this, await makeClip({ width: 1920, height: 1080, seconds: 30 }), {
    title: "Busy",
  });
});

When("I open the video list", async function (this: OpenVodWorld) {
  await openDashboard(this, { session: session(this), path: "/videos" });
});

Then("I see its processing percentage", async function (this: OpenVodWorld) {
  await videoRow(this, "Busy").getByText(/^Processing [1-9]\d?%$/).waitFor({ timeout: 40_000 });
});

When("I copy the embed code of {string}", async function (this: OpenVodWorld, title: string) {
  const page = await this.openPage();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openDashboard(this, { session: session(this) });
  await videoRow(this, title).getByRole("button", { name: /Copy the embed code of/ }).click();
});

Then(
  "the clipboard holds an iframe for {string} that allows {string}",
  async function (this: OpenVodWorld, title: string, feature: string) {
    const code = await this.page!.evaluate(() => navigator.clipboard.readText());
    assert.match(code, /^<iframe /);
    assert.ok(code.includes(`${this.playerUrl}/embed/${this.library.row.slug}/${this.videoId(title)}`), code);
    assert.ok(/ allow="([^"]+)"/.exec(code)![1]!.split("; ").includes(feature), code);
  },
);
