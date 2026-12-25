import assert from "node:assert/strict";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { Given, Then, When } from "@cucumber/cucumber";
import { playNatively } from "../../support/media.js";
import { createReadyVideo, listKeys, waitForVersion } from "../../support/videos.js";
import type { OpenVodWorld } from "../world.js";

const BACKUP = "/tmp/open-vod.dump";

interface BackupWorld extends OpenVodWorld {
  encodedBefore: number;
}

/** The commands of docs/backup-restore.md, inside the Postgres container. */
async function backUp(world: OpenVodWorld): Promise<void> {
  await world.runCompose([
    "exec", "-T", "postgres", "pg_dump", "-U", "openvod", "-Fc", "-f", BACKUP, "openvod",
  ]);
}

async function restore(world: OpenVodWorld): Promise<void> {
  await world.useOwnDatabase({ empty: true });
  const name = new URL(world.databaseUrl).pathname.slice(1);
  await world.runCompose([
    "exec", "-T", "postgres", "pg_restore", "-U", "openvod", "--exit-on-error", "-d", name, BACKUP,
  ]);
}

async function play(world: OpenVodWorld, videoId: string): Promise<void> {
  const session = await world.client.videos.createPlaybackSession(videoId, { viewerId: "u-42" });
  assert.ok((await playNatively(session.manifestUrl)) > 0);
}

Given(
  "a database backup and the master key of a deployment",
  async function (this: BackupWorld) {
    await createReadyVideo(this, "Before the disaster", { seconds: 20 });
    await backUp(this);
  },
);

When(
  "the operator restores them on a new deployment that uses the same buckets",
  async function (this: BackupWorld) {
    await restore(this);
    await this.startInstance();
  },
);

Then("existing videos play", async function (this: BackupWorld) {
  await play(this, this.videoId("Before the disaster"));
});

Given("a restored database", async function (this: BackupWorld) {
  await backUp(this);
  await restore(this);
});

Given("a KEY_ENCRYPTION_KEY that does not match it", function (this: BackupWorld) {
  this.apiEnvOverrides.KEY_ENCRYPTION_KEY = "f".repeat(64);
});

Then(
  "it exits with a message saying the content keys cannot be unwrapped",
  function (this: BackupWorld) {
    assert.equal(this.apiStartResult?.exited, true);
    assert.notEqual(this.apiStartResult?.exitCode, 0);
    assert.match(this.apiStartResult!.stderr, /content keys cannot be unwrapped/i);
  },
);

async function countTranscodes(world: OpenVodWorld): Promise<number> {
  const res = await world.getPool().query(
    `SELECT 1 FROM jobs j JOIN videos v ON v.id = j.video_id
     WHERE v.library_id = $1 AND j.queue = 'transcode'`,
    [world.library.row.id],
  );
  return res.rowCount ?? 0;
}

Given("the media bucket was lost", async function (this: BackupWorld) {
  await this.createLibrary();
  for (const name of ["One", "Two"]) {
    const id = await createReadyVideo(this, name, { seconds: 20 });
    // Only these videos, because the scenarios share one bucket.
    for (const prefix of [`videos/${id}/`, `images/${id}/`]) {
      for (const Key of await listKeys(this, "media", prefix)) {
        await this.getS3().send(new DeleteObjectCommand({ Bucket: this.s3BucketMedia, Key }));
      }
    }
    await assert.rejects(play(this, id));
  }
  this.encodedBefore = await countTranscodes(this);
});

When("the operator repackages every video", async function (this: BackupWorld) {
  const result = await this.runCli(["repackage", "--all"], {
    env: { OPEN_VOD_API_URL: this.apiUrl, OPEN_VOD_API_KEY: this.library.key },
  });
  // Which video failed, and why, is in the ordinary output.
  assert.equal(result.code, 0, `${result.stdout}\n${result.stderr}`);
});

Then("every video plays again", async function (this: BackupWorld) {
  for (const id of this.videos.values()) {
    assert.equal((await waitForVersion(this, id)).version, 2);
    await play(this, id);
  }
});

Then("no video is transcoded again", async function (this: BackupWorld) {
  assert.equal(await countTranscodes(this), this.encodedBefore);
});
