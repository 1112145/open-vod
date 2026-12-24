import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { createApiKey, sha256Hex } from "@open-vod/core";
import { OpenVodClient, type PlaybackSession } from "@open-vod/sdk";
import { signInAs } from "../../support/accounts.js";
import { createReadyVideo } from "../../support/videos.js";
import type { OpenVodWorld } from "../world.js";

interface KeysWorld extends OpenVodWorld {
  created: { apiKey: { id: string }; key: string };
  otherKey: string;
  owner: OpenVodClient;
}

const clientOf = (world: KeysWorld): OpenVodClient =>
  new OpenVodClient({ baseUrl: world.apiUrl, apiKey: world.otherKey });

When(
  "an admin creates an API key named {string} for library {string}",
  async function (this: KeysWorld, name: string, library: string) {
    this.owner = await signInAs(this, `owner-${Date.now()}@example.com`, "owner");
    // v0.1 has one library per instance, which is the one owners work in.
    await this.owner.library.update({ name: library });
    this.created = await this.owner.apiKeys.create({ name, scope: "full" });
  },
);

Then("the key is shown once in the response", async function (this: KeysWorld) {
  assert.match(this.created.key, /^ovk_/);
  assert.ok(!JSON.stringify(await this.owner.apiKeys.list()).includes(this.created.key));
});

Then("only a hash of the key is stored", async function (this: KeysWorld) {
  const res = await this.getPool().query("SELECT * FROM api_keys WHERE id = $1", [
    this.created.apiKey.id,
  ]);
  assert.equal(res.rows[0].key_hash, sha256Hex(this.created.key));
  assert.ok(!JSON.stringify(res.rows[0]).includes(this.created.key));
});

Given(
  "an API key of library {string} with the scope {string}",
  async function (this: KeysWorld, library: string, scope: "playback") {
    const { row } = await this.createLibrary(library);
    this.otherKey = (
      await createApiKey(this.getPool(), { libraryId: row.id, name: "limited", scope })
    ).key;
    await createReadyVideo(this, "Intro", { seconds: 10 });
  },
);

When("I create a playback session with that key", async function (this: KeysWorld) {
  await this.attempt(() =>
    clientOf(this).videos.createPlaybackSession(this.videoId("Intro"), { viewerId: "u-42" }),
  );
});

Then("the session is created", function (this: KeysWorld) {
  assert.ok((this.result as PlaybackSession).manifestUrl, JSON.stringify(this.lastError));
});

When("I delete a video with that key", async function (this: KeysWorld) {
  await this.attempt(() => clientOf(this).videos.remove(this.videoId("Intro")));
});

Given("an API key that was revoked", async function (this: KeysWorld) {
  this.owner = await signInAs(this, `owner-${Date.now()}@example.com`, "owner");
  const { apiKey, key } = await this.owner.apiKeys.create({ name: "old", scope: "full" });
  this.otherKey = key;
  await clientOf(this).videos.list();
  await this.owner.apiKeys.revoke(apiKey.id);
});

When("I list videos with that key", async function (this: KeysWorld) {
  await this.attempt(() => clientOf(this).videos.list());
});
