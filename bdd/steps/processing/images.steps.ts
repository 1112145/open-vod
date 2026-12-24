import assert from "node:assert/strict";
import { Given, Then } from "@cucumber/cucumber";
import { averageColour, makeMedia } from "../../support/media.js";
import { uploadVideo, waitForVersion } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

Given("a ready video of {int} minutes", async function (this: OpenVodWorld, minutes: number) {
  // Blue, but red for 20 seconds around the moment the poster has to come from.
  const poster = minutes * 6;
  const path = await makeMedia(`poster-${minutes}.mp4`, [
    "-f", "lavfi", "-i", `color=blue:size=640x360:rate=5:duration=${minutes * 60}`,
    "-vf", `drawbox=color=red:t=fill:enable='between(t,${poster - 10},${poster + 10})'`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
  ]);
  this.currentVideoId = await uploadVideo(this, path);
  await waitForVersion(this, this.currentVideoId);
});

const posterOf = (world: OpenVodWorld) =>
  waitFor("the poster", async () => (await world.client.videos.get(world.currentVideoId!)).posterUrl);

Then(/^its poster is the frame at (\d+) minutes?$/, async function (this: OpenVodWorld, _minute: string) {
  for (const url of Object.values(await posterOf(this))) {
    const [red, , blue] = await averageColour(url);
    assert.ok(red > 200 && blue < 60, `${url}: red ${red}, blue ${blue}`);
  }
});

Then("the poster is available as WebP and JPEG through the CDN", async function (this: OpenVodWorld) {
  const { webp, jpeg } = await posterOf(this);
  for (const [url, type] of [[webp, "image/webp"], [jpeg, "image/jpeg"]] as const) {
    assert.ok(url.startsWith(`${this.mediaUrl}/`), url);
    const res = await fetch(url);
    assert.deepEqual([res.status, res.headers.get("content-type")], [200, type]);
  }
});
