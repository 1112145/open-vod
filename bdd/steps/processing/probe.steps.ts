import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Given, Then, When } from "@cucumber/cucumber";
import { averageColour, makeLongClip, makeMedia } from "../../support/media.js";
import { findVersion, findVideo, uploadVideo, waitForJob } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import { downloadRenditions } from "./transcode.steps.js";
import type { OpenVodWorld } from "../world.js";

interface ProbeWorld extends OpenVodWorld {
  sourcePath: string;
}

Given(
  "an uploaded 1920x1080 30 fps H.264 source of {int} minutes with AAC audio",
  async function (this: ProbeWorld, minutes: number) {
    this.sourcePath = await makeLongClip({ width: 1920, height: 1080, seconds: minutes * 60 });
  },
);

Given(
  /^an uploaded (audio-only MP3 file|text file renamed to \.mp4|video longer than the duration limit)$/,
  async function (this: ProbeWorld, source: string) {
    if (source.startsWith("audio")) {
      this.sourcePath = await makeMedia("tone.mp3", ["-f", "lavfi", "-i", "sine=duration=2"]);
    } else if (source.startsWith("text")) {
      const folder = await mkdtemp(join(tmpdir(), "open-vod-text-"));
      this.cleanups.push(() => rm(folder, { recursive: true }));
      this.sourcePath = join(folder, "notes.mp4");
      await writeFile(this.sourcePath, "These are notes, not a video.\n".repeat(100));
    } else {
      // One picture a second keeps four hours of video small.
      this.sourcePath = await makeLongClip({
        width: 320, height: 180, fps: 1, seconds: 4 * 3600 + 60, audio: false, loopSeconds: 60,
      });
    }
  },
);

When("the probe job runs", async function (this: ProbeWorld) {
  const id = await uploadVideo(this, this.sourcePath);
  this.currentVideoId = id;
  await waitFor("the probe job", async () => {
    const res = await this.getPool().query(
      "SELECT 1 FROM jobs WHERE video_id = $1 AND queue = 'probe' AND status IN ('completed', 'failed')",
      [id],
    );
    return res.rowCount === 1;
  });
});

Then("the video records a duration of {int} minutes", async function (this: ProbeWorld, minutes: number) {
  const video = await this.client.videos.get(this.currentVideoId!);
  assert.ok(Math.abs(video.durationSeconds! - minutes * 60) < 1, `${video.durationSeconds}`);
});

Then(
  "the video records a width of {int} and a height of {int}",
  async function (this: ProbeWorld, width: number, height: number) {
    const video = await this.client.videos.get(this.currentVideoId!);
    assert.deepEqual([video.width, video.height], [width, height]);
  },
);

Then("a {string} job is queued", async function (this: ProbeWorld, queue: string) {
  const id = this.currentVideoId!;
  const job = await waitForJob(this, id, queue);
  // Nobody waits for the result, and encoding 12 minutes would hold up the next scenarios.
  await (await this.getBoss()).deleteJob(queue, job.pg_boss_job_id);
  await this.runCompose(["restart", "-t", "0", "worker"]);
});

Then("no {string} job is queued", async function (this: ProbeWorld, queue: string) {
  const res = await this.getPool().query(
    "SELECT 1 FROM jobs WHERE video_id = $1 AND queue = $2",
    [this.currentVideoId, queue],
  );
  assert.equal(res.rowCount, 0);
  assert.equal((await findVideo(this, this.currentVideoId!)).status, "failed");
});

Given(
  "an uploaded phone video stored as 1920x1080 with a 90 degree rotation flag",
  async function (this: ProbeWorld) {
    // Red on the left half of the stored picture, so it is clear which side ends up on top.
    const stored = await makeMedia("phone-stored.mp4", [
      "-f", "lavfi", "-i", "color=blue:size=1920x1080:rate=30:duration=3",
      "-vf", "drawbox=x=0:y=0:w=960:h=1080:color=red:t=fill",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    ]);
    this.sourcePath = await makeMedia("phone.mp4", [
      "-display_rotation", "90", "-i", stored, "-c", "copy",
    ]);
  },
);

Then(
  "every rendition plays upright in portrait orientation",
  async function (this: ProbeWorld) {
    // FFmpeg turns the source upright when it decodes it, as phones do.
    const top = "iw:ih/4:0:0";
    const [red, , blue] = await averageColour(this.sourcePath, { crop: top });
    const { clean_renditions: renditions } = await findVersion(this, this.currentVideoId!);
    assert.equal(renditions.length, 4);
    for (const { name, path, streams } of await downloadRenditions(this)) {
      const video = streams.find((stream) => stream.codec_type === "video")!;
      assert.ok(video.height! > video.width!, name);
      const colour = await averageColour(path, { crop: top });
      assert.equal(colour[0] > colour[2], red > blue, name);
      assert.ok(Math.abs(colour[0] - colour[2]) > 150, `${name}: ${colour.join()}`);
    }
  },
);

