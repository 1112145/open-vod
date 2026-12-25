import assert from "node:assert/strict";
import { createDecipheriv } from "node:crypto";
import { Given, Then, When } from "@cucumber/cucumber";
import { type ContentKeyRow, contentKeyAad, parseMasterKey, unwrapKey } from "@open-vod/core";
import type { PlaybackSession } from "@open-vod/sdk";
import { clientFor, openDashboard, signInAs } from "../../support/accounts.js";
import { playNatively } from "../../support/media.js";
import { openHostPage, pressPlay, sendToPlayer } from "../../support/playback.js";
import { TEST_MASTER_KEY } from "../../support/stack.js";
import type { OpenVodWorld } from "../world.js";

interface StrictWorld extends OpenVodWorld {
  key: Buffer;
  segment: Buffer;
  segmentIv: Buffer;
  earlierSession: PlaybackSession;
}

const newSession = (world: StrictWorld): Promise<PlaybackSession> =>
  world.client.videos.createPlaybackSession(world.videoId("v1"), { viewerId: "u-42" });

async function fetchBytes(url: string): Promise<Buffer> {
  const res = await fetch(url);
  assert.equal(res.status, 200, url);
  return Buffer.from(await res.arrayBuffer());
}

const fetchKey = (world: StrictWorld, session: PlaybackSession): Promise<Buffer> =>
  fetchBytes(`${world.apiUrl}/keys/${session.videoId}/0?token=${session.token}`);

async function contentKey(world: StrictWorld): Promise<Buffer> {
  const res = await world.getPool().query<ContentKeyRow>(
    "SELECT * FROM content_keys WHERE video_id = $1 AND key_index = 0",
    [world.videoId("v1")],
  );
  const row = res.rows[0]!;
  return unwrapKey(row.wrapped_key, contentKeyAad(row.id), parseMasterKey(TEST_MASTER_KEY));
}

/** As described in docs/native-apps.md. */
function unwrapWith(secret: string, wrapped: Buffer): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(secret, "base64"), wrapped.subarray(0, 12));
  decipher.setAuthTag(wrapped.subarray(-16));
  return Buffer.concat([decipher.update(wrapped.subarray(12, -16)), decipher.final()]);
}

Given("a library with strict mode turned on", async function (this: StrictWorld) {
  await this.createLibrary();
  await this.allowOrigins(this.pageOrigin);
  await this.getPool().query("UPDATE libraries SET strict_mode = true WHERE id = $1", [
    this.library.row.id,
  ]);
});

When("the player requests a key of video {string}", async function (this: StrictWorld, _name: string) {
  this.key = await fetchKey(this, this.session as PlaybackSession);
});

Then("the response is not the raw content key", async function (this: StrictWorld) {
  assert.equal(this.key.includes(await contentKey(this)), false);
});

Then(
  "it unwraps to the content key with the session's secret",
  async function (this: StrictWorld) {
    const { keySecret } = this.session as PlaybackSession;
    assert.deepEqual(unwrapWith(keySecret!, this.key), await contentKey(this));
  },
);

Then("the secret of another session does not unwrap it", async function (this: StrictWorld) {
  const other = await newSession(this);
  assert.throws(() => unwrapWith(other.keySecret!, this.key));
});

When(
  "a viewer plays video {string} in the project's player",
  async function (this: StrictWorld, name: string) {
    await openHostPage(this, this.videoId(name));
    await pressPlay(this);
  },
);

Then("it plays on after a jump", async function (this: StrictWorld) {
  await sendToPlayer(this, "setCurrentTime", 40);
  await this.waitForPlayback("the video to play from 40 seconds", ({ time }) => time > 41);
});

Given(
  "a valid playlist URL of a session for video {string}",
  async function (this: StrictWorld, _name: string) {
    this.session = await newSession(this);
  },
);

When(
  "a generic HLS downloader fetches the playlist, the keys and the segments",
  async function (this: StrictWorld) {
    const master = (await fetchBytes(this.session!.manifestUrl)).toString();
    const playlist = (await fetchBytes(master.split("\n").find((line) => /^http/.test(line))!)).toString();
    this.key = await fetchBytes(/URI="([^"]+\/keys\/[^"]+)"/.exec(playlist)![1]!);
    this.segmentIv = Buffer.from(/IV=0x([0-9a-f]+)/i.exec(playlist)![1]!.padStart(32, "0"), "hex");
    this.segment = await fetchBytes(playlist.split("\n").find((line) => /^http/.test(line))!);
  },
);

Then("the downloaded segments do not decrypt", async function (this: StrictWorld) {
  const decrypt = (key: Buffer): Buffer => {
    const decipher = createDecipheriv("aes-128-cbc", key, this.segmentIv);
    return Buffer.concat([decipher.update(this.segment), decipher.final()]);
  };
  // The right key works, so what follows does not fail for another reason.
  const plain = decrypt(await contentKey(this)).subarray(0, 16);
  for (let start = 0; start + 16 <= this.key.length; start += 1) {
    let result: Buffer;
    try {
      result = decrypt(this.key.subarray(start, start + 16));
    } catch {
      continue; // Bad padding.
    }
    assert.notDeepEqual(result.subarray(0, 16), plain);
  }
  // FFmpeg is what most downloaders use.
  assert.equal(await playNatively(this.session!.manifestUrl).catch(() => 0), 0);
});

// --- Settings ---

When(
  "an owner turns strict mode on in the settings of library {string}",
  async function (this: StrictWorld, name: string) {
    await this.getPool().query("UPDATE libraries SET strict_mode = false WHERE id = $1", [
      this.library.row.id,
    ]);
    this.earlierSession = await newSession(this);
    const { slug } = (await this.useLibrary(name)).row;
    const email = `owner-${Date.now()}@example.com`;
    await signInAs(this, email, "owner");
    const session = this.sessions.get(email)!;
    const page = await openDashboard(this, { session, path: `/libraries/${slug}/settings` });
    await page.getByLabel("Strict mode").check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Settings saved").waitFor();
    assert.equal((await clientFor(this, session, slug).library.get()).strictMode, true);
  },
);

Then(
  "the keys of new sessions in library {string} are wrapped",
  async function (this: StrictWorld, _name: string) {
    const session = await newSession(this);
    assert.deepEqual(
      unwrapWith(session.keySecret!, await fetchKey(this, session)),
      await contentKey(this),
    );
  },
);

Then(
  "a session that was already open keeps getting keys it can use",
  async function (this: StrictWorld) {
    assert.equal(this.earlierSession.keySecret, null);
    assert.deepEqual(await fetchKey(this, this.earlierSession), await contentKey(this));
  },
);
