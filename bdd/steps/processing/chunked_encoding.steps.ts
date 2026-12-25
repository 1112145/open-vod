import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { uuidv7 } from "@open-vod/core";
import { listPackets, makeMedia } from "../../support/media.js";
import { findVersion, listKeys, uploadVideo, waitForVersion } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";
import { downloadRenditions } from "./transcode.steps.js";

interface ChunkWorld extends OpenVodWorld {
  chunkSource: string;
}

/** Fewer keyframes than the renditions have, so chunks never start at one of the source. */
const makeSource = (seconds: number, rate = "30000/1001"): Promise<string> =>
  makeMedia(`chunks-${seconds}s.mp4`, [
    "-f", "lavfi", "-i", `testsrc2=size=1280x720:rate=${rate}:duration=${seconds}`,
    "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`,
    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "30", "-g", "200", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-shortest",
  ]);

Given(
  /^(\d) workers? that splits? sources into chunks of (\d+) seconds$/,
  { timeout: 90_000 },
  async function (this: ChunkWorld, workers: string, seconds: string) {
    await this.waitForProcessingReady();
    this.scaledWorkers = Number(workers) > 1;
    this.cleanups.push(async () => {
      await this.runCompose(["up", "-d", "--no-deps", "--wait", "worker"]);
    });
    await this.runCompose(
      ["up", "-d", "--no-deps", "--wait", "--scale", `worker=${workers}`, "worker"],
      { ENCODING_CHUNK_SECONDS: seconds },
    );
  },
);

When(
  "a 1-minute source at 29.97 fps is uploaded",
  { timeout: 200_000 },
  async function (this: ChunkWorld) {
    this.chunkSource = await makeSource(60);
    this.currentVideoId = await uploadVideo(this, this.chunkSource);
    await waitForVersion(this, this.currentVideoId, "ready", 180_000);
  },
);

Then("more than one worker encoded a part of it", async function (this: ChunkWorld) {
  const { rows } = await this.getPool().query<{ worker_id: string }>(
    `SELECT DISTINCT a.worker_id
     FROM jobs j
     JOIN job_attempts a ON a.job_id = j.id
     JOIN pgboss.job b ON b.id = j.pg_boss_job_id::uuid
     WHERE j.video_id = $1
       AND (j.queue = 'transcode' OR (j.queue = 'chunk' AND b.output->>'encoded' = 'true'))`,
    [this.currentVideoId],
  );
  assert.ok(rows.length > 1, `${rows.length} worker`);
});

Then(
  "the renditions have the same frames, keyframes and sound as those of a single worker",
  { timeout: 200_000 },
  async function (this: ChunkWorld) {
    const chunked = await downloadRenditions(this);
    await this.recreateWorker({ ENCODING_CHUNK_SECONDS: "0" });
    const id = await uploadVideo(this, this.chunkSource, { title: "Whole" });
    await waitForVersion(this, id, "ready", 180_000);
    const whole = await downloadRenditions(this, id);
    assert.deepEqual(chunked.map(({ name }) => name), ["360p", "480p", "720p"]);
    for (const [index, { name, path }] of chunked.entries()) {
      for (const stream of ["v", "a"] as const) {
        const expected = await listPackets(whole[index]!.path, stream);
        assert.ok(expected.length > 1000);
        const packets = await listPackets(path, stream);
        if (stream === "a") {
          // The last one is cut where the sound ends. Copying it rounds that to a millisecond.
          const [last, wanted] = [packets.pop()!, expected.pop()!].map((line) => line.split(","));
          assert.equal(last![0], wanted![0]);
          assert.ok(Math.abs(Number(last![1]) - Number(wanted![1])) <= 48, `${name}: ${last}`);
        }
        assert.deepEqual(packets, expected, `${name} ${stream}`);
      }
    }
  },
);

Then("no chunk is left in storage", async function (this: ChunkWorld) {
  assert.deepEqual(await listKeys(this, "private", `_tmp/transcode/${this.currentVideoId}/`), []);
  const { id, encoding_plan: plan } = await findVersion(this, this.currentVideoId!);
  assert.equal(plan, null);
  const { rows } = await this.getPool().query(
    "SELECT 1 FROM encoding_chunks WHERE video_version_id = $1",
    [id],
  );
  assert.equal(rows.length, 0);
});

When(
  "a worker claims a chunk of a 1-minute source and disappears",
  { timeout: 90_000 },
  async function (this: ChunkWorld) {
    this.currentVideoId = await uploadVideo(this, await makeSource(60));
    await waitFor(
      "a free chunk",
      async () => {
        const { rowCount } = await this.getPool().query(
          `UPDATE encoding_chunks SET claimed_by = $2, claimed_until = now() + interval '15 seconds'
           WHERE (video_version_id, chunk_index) = (
             SELECT c.video_version_id, c.chunk_index
             FROM encoding_chunks c JOIN video_versions v ON v.id = c.video_version_id
             WHERE v.video_id = $1 AND c.claimed_by IS NULL
             ORDER BY c.chunk_index DESC LIMIT 1 FOR UPDATE OF c SKIP LOCKED
           )`,
          [this.currentVideoId, uuidv7()],
        );
        return rowCount === 1;
      },
      { everyMs: 20 },
    );
  },
);

Then("the video still becomes ready", { timeout: 200_000 }, async function (this: ChunkWorld) {
  await waitForVersion(this, this.currentVideoId!, "ready", 180_000);
  const { duration } = (await downloadRenditions(this))[0]!;
  assert.ok(Math.abs(duration - 60) < 0.2, `${duration} s`);
});

When("a 30-second source is uploaded", { timeout: 90_000 }, async function (this: ChunkWorld) {
  this.currentVideoId = await uploadVideo(this, await makeSource(30));
  await waitForVersion(this, this.currentVideoId);
});

Then("the video becomes ready without any chunk job", async function (this: ChunkWorld) {
  const { rows } = await this.getPool().query<{ queue: string }>(
    "SELECT queue FROM jobs WHERE video_id = $1",
    [this.currentVideoId],
  );
  assert.ok(rows.some(({ queue }) => queue === "transcode"));
  assert.ok(!rows.some(({ queue }) => queue === "chunk"));
});
