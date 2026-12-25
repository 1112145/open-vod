import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { averageColour, makeMedia } from "../../support/media.js";
import { readObject, uploadVideo, waitForPreviews, waitForVersion } from "../../support/videos.js";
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

// --- Seek previews ---

interface PreviewsWorld extends OpenVodWorld {
  previews: { start: number; url: string; box: number[] }[];
}

const seconds = (time: string): number =>
  time.split(":").reduce((total, part) => total * 60 + Number(part), 0);

When("the sprite job runs", async function (this: PreviewsWorld) {
  const key = await waitForPreviews(this, this.currentVideoId!);
  const vtt = (await readObject(this, "media", key)).body.toString();
  this.previews = [...vtt.matchAll(/^(\S+) --> \S+\n(\S+)#xywh=([\d,]+)$/gm)].map(
    ([, start, sheet, box]) => ({
      start: seconds(start!),
      url: `${this.mediaUrl}/${key.replace("previews.vtt", sheet!)}`,
      box: box!.split(",").map(Number),
    }),
  );
});

Then(
  "{int} frames are captured, one every {int} seconds",
  async function (this: PreviewsWorld, count: number, interval: number) {
    assert.deepEqual(
      this.previews.map(({ start }) => start),
      Array.from({ length: count }, (_, index) => index * interval),
    );
    // The picture is red from 2:20 to 2:40, and blue otherwise.
    for (const start of [0, 130, 140, 150, 160, 170, 1000, 1490]) {
      const { url, box } = this.previews[start / interval]!;
      const [x, y, width, height] = box;
      const [red, , blue] = await averageColour(url, { crop: `${width}:${height}:${x}:${y}` });
      const isRed = red > 200 && blue < 60;
      assert.equal(isRed, start >= 140 && start <= 160, `${start} s: red ${red}, blue ${blue}`);
    }
  },
);

Then(
  "they are packed into {int} sheets of at most {int} tiles of {int}x{int}",
  function (this: PreviewsWorld, sheets: number, tiles: number, width: number, height: number) {
    const urls = [...new Set(this.previews.map(({ url }) => url))];
    assert.equal(urls.length, sheets);
    for (const url of urls) {
      assert.ok(this.previews.filter((preview) => preview.url === url).length <= tiles);
    }
    assert.ok(this.previews.every(({ box }) => box[2] === width && box[3] === height));
  },
);

Then(
  "a WebVTT file maps each {int}-second range to a tile with {string}",
  async function (this: PreviewsWorld, _interval: number, fragment: string) {
    const video = this.currentVideoId!;
    const answer = await fetch(`${this.apiUrl}/play/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ library: this.library.row.slug, video, token: this.signToken(video) }),
    });
    const { previewsUrl } = (await answer.json()) as { previewsUrl: string };
    const res = await fetch(previewsUrl);
    assert.equal(res.headers.get("content-type"), "text/vtt; charset=utf-8");
    const vtt = await res.text();
    assert.equal(vtt.split(fragment).length - 1, this.previews.length);
    const [sheet] = /https?:\S+(?=#xywh)/.exec(vtt)!;
    assert.equal((await fetch(sheet)).status, 200, sheet);
    assert.equal((await fetch(previewsUrl.replace(/token=.*/, "token=wrong"))).status, 401);
  },
);
