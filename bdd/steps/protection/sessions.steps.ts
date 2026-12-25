import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { signEmbedToken } from "@open-vod/core";
import { type OpenVodClient, OpenVodError, type PlaybackSession } from "@open-vod/sdk";
import type { Page } from "playwright";
import { clientFor, signInAs } from "../../support/accounts.js";
import { playNatively } from "../../support/media.js";
import { embedUrl, IFRAME } from "../../support/playback.js";
import { createReadyVideo } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

interface SessionWorld extends OpenVodWorld {
  answer: {
    sessionId: string;
    sessionToken: string;
    manifestUrl: string;
    viewerId: string;
    watermark: string;
    video: { id: string };
  };
  keyVideo: string;
  owner?: OpenVodClient;
  tabs: Page[];
}

Given("a library {string} with an embed secret", async function (this: SessionWorld, name: string) {
  const { row } = await this.createLibrary(name);
  assert.ok(row.embed_secrets.length > 0);
});

Given("the library allows the origin {string}", async function (this: SessionWorld, origin: string) {
  await this.allowOrigins(origin);
});

Given(
  "an embed token for video {string}, viewer {string} and watermark {string}, signed with the embed secret and expiring in 1 hour",
  function (this: SessionWorld, name: string, viewer: string, watermark: string) {
    this.embedToken = this.signToken(this.videoId(name), { viewer, watermark, expiresIn: 3600 });
  },
);

Given(
  /^an embed token for video "([^"]+)" that (.+)$/,
  async function (this: SessionWorld, name: string, problem: string) {
    const id = this.videoId(name);
    this.embedToken = {
      "is signed with another secret": () => this.signToken(id, { secret: "x".repeat(43) }),
      "expired 1 minute ago": () => this.signToken(id, { expiresIn: -60 }),
      'was issued for video "v2"': () => this.signToken("0190b0b0-0000-7000-8000-000000000002"),
    }[problem]!();
  },
);

/** What the embed page does when it opens. */
async function exchangeToken(world: SessionWorld, name: string): Promise<void> {
  world.lastError = undefined;
  const res = await fetch(`${world.apiUrl}/play/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: world.playerUrl },
    body: JSON.stringify({
      library: world.library.row.slug,
      video: world.videoId(name),
      token: world.embedToken,
    }),
  });
  const body = (await res.json()) as { error?: { code: string; message: string } };
  if (body.error) world.lastError = new OpenVodError(res.status, body.error.code, body.error.message);
  else world.answer = body as unknown as SessionWorld["answer"];
}

When("the player exchanges the token", async function (this: SessionWorld) {
  await exchangeToken(this, "v1");
});

async function countSessions(world: SessionWorld): Promise<number> {
  const res = await world
    .getPool()
    .query("SELECT 1 FROM playback_sessions WHERE library_id = $1", [world.library.row.id]);
  return res.rowCount ?? 0;
}

Then(
  "a playback session is created for video {string} and viewer {string}",
  async function (this: SessionWorld, name: string, viewer: string) {
    assert.equal(this.lastError, undefined);
    assert.equal(await countSessions(this), 1);
    assert.deepEqual([this.answer.video.id, this.answer.viewerId], [this.videoId(name), viewer]);
  },
);

Then(
  "the response contains a session token and a manifest URL",
  async function (this: SessionWorld) {
    assert.ok(this.answer.sessionToken);
    assert.equal((await fetch(this.answer.manifestUrl)).status, 200);
  },
);

Then("no playback session is created", async function (this: SessionWorld) {
  assert.equal(await countSessions(this), 0);
});

Given("video {string} has been deleted", async function (this: SessionWorld, name: string) {
  await this.client.videos.remove(this.videoId(name));
});

When(
  "the player exchanges a valid embed token for video {string}",
  async function (this: SessionWorld, name: string) {
    this.embedToken = this.signToken(this.videoId(name));
    await exchangeToken(this, name);
  },
);

When(
  "I create a playback session for video {string} and viewer {string}",
  async function (this: SessionWorld, name: string, viewerId: string) {
    this.session = await this.client.videos.createPlaybackSession(this.videoId(name), { viewerId });
  },
);

Then(
  "the response contains a manifest URL that plays in a native HLS player",
  async function (this: SessionWorld) {
    // FFmpeg reads playlists, keys and segments itself, like the players of iOS and Android.
    assert.ok((await playNatively(this.session!.manifestUrl)) >= 50);
  },
);

// --- Playlists and keys ---

async function startSession(world: SessionWorld, name: string): Promise<PlaybackSession> {
  const session = await world.client.videos.createPlaybackSession(world.videoId(name), {
    viewerId: "u-42",
  });
  world.session = session;
  world.keyVideo = name;
  return session;
}

Given(
  "an active playback session for video {string}",
  async function (this: SessionWorld, name: string) {
    await this.requireLibrary();
    if (!this.videos.has(name)) await createReadyVideo(this, name, { seconds: 20 });
    await startSession(this, name);
  },
);

When("an admin revokes the session", async function (this: SessionWorld) {
  await this.client.playbackSessions.revoke(this.session!.id);
});

async function get(world: SessionWorld, path: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${world.apiUrl}${path}`, { headers });
  world.lastResponse = {
    status: res.status,
    // Kept byte for byte, because a key is not text.
    body: Buffer.from(await res.arrayBuffer()).toString("latin1"),
    headers: res.headers,
  };
  return world.lastResponse;
}

const requestKey = (world: SessionWorld, video: string, token?: string) =>
  get(
    world,
    `/keys/${world.videoId(video)}/0${token === undefined ? "" : `?token=${token}`}`,
    { "user-agent": "bdd-player/1.0" },
  );

Then(
  "the next key request of that session fails with status {int}",
  async function (this: SessionWorld, status: number) {
    assert.equal((await requestKey(this, this.keyVideo, this.session!.token)).status, status);
  },
);

Given("the player origin is {string}", async function (this: SessionWorld, origin: string) {
  await this.startInstance({ PUBLIC_PLAYER_URL: origin });
});

When(
  "the player requests a key of video {string} with its session token",
  async function (this: SessionWorld, name: string) {
    await requestKey(this, name, this.session!.token);
  },
);

Then(
  "the response is {int} bytes of type {string}",
  function (this: SessionWorld, size: number, type: string) {
    assert.equal(this.lastResponse!.status, 200);
    assert.equal(this.lastResponse!.body.length, size);
    assert.equal(this.lastResponse!.headers.get("content-type"), type);
  },
);

Then(
  "the response allows the origin {string} and no other",
  async function (this: SessionWorld, origin: string) {
    assert.equal(this.lastResponse!.headers.get("access-control-allow-origin"), origin);
    const res = await fetch(
      `${this.apiUrl}/keys/${this.videoId("v1")}/0?token=${this.session!.token}`,
      { headers: { origin: "https://copycat.example.net" } },
    );
    assert.equal(res.headers.get("access-control-allow-origin"), origin);
  },
);

const expire = (world: SessionWorld) =>
  world
    .getPool()
    .query("UPDATE playback_sessions SET expires_at = now() - interval '1 second' WHERE id = $1", [
      world.session!.id,
    ]);

const KEY_REQUESTS: Record<string, (world: SessionWorld) => Promise<unknown>> = {
  "without a token": (world) => requestKey(world, "v1"),
  "with an expired session token": async (world) => {
    await expire(world);
    await requestKey(world, "v1", world.session!.token);
  },
  "of another video with this session token": async (world) => {
    await createReadyVideo(world, "v2", { seconds: 10 });
    await requestKey(world, "v2", world.session!.token);
  },
  "after the session was revoked": async (world) => {
    await world.client.playbackSessions.revoke(world.session!.id);
    await requestKey(world, "v1", world.session!.token);
  },
  "more often than the per-session limit allows": async (world) => {
    for (let i = 0; i < 60; i += 1) {
      assert.equal((await requestKey(world, "v1", world.session!.token)).status, 200);
    }
    await requestKey(world, "v1", world.session!.token);
  },
};

When(
  /^the player requests a key (without|with an|of another|after|more) ?(.*)$/,
  async function (this: SessionWorld, start: string, rest: string) {
    await KEY_REQUESTS[`${start} ${rest}`]!(this);
  },
);

Then("no key bytes are returned", function (this: SessionWorld) {
  assert.ok(JSON.parse(this.lastResponse!.body).error.code);
});

Then(
  "the request is logged with the session ID, IP address and user agent",
  function (this: SessionWorld) {
    const line = this.apiOutput.split("\n").find((item) => item.includes('"key_request"'))!;
    const entry = JSON.parse(line) as Record<string, unknown>;
    assert.equal(entry.sessionId, this.session!.id);
    assert.match(String(entry.ip), /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/);
    assert.equal(entry.userAgent, "bdd-player/1.0");
    assert.ok(!line.includes(this.session!.token), "the token must not end up in the log");
  },
);

Given("the public API URL is {string}", function (this: SessionWorld, url: string) {
  this.apiEnvOverrides.PUBLIC_API_URL = url;
});

Given("the CDN base URL is {string}", function (this: SessionWorld, url: string) {
  this.apiEnvOverrides.CDN_BASE_URL = url;
});

Given(
  "an active playback session for a ready video with renditions 360p and 720p",
  async function (this: SessionWorld) {
    await createReadyVideo(this, "v1", { seconds: 20, renditions: ["360p", "720p"] });
    await this.startInstance();
    await startSession(this, "v1");
  },
);

/** Public addresses of the scenario do not exist, so ask the API under test directly. */
const pathOf = (url: string): string => new URL(url).pathname + new URL(url).search;

async function requestMaster(world: SessionWorld): Promise<string[]> {
  const { manifestUrl } = world.session!;
  assert.ok(manifestUrl.startsWith("https://api.example.com/play/"), manifestUrl);
  const { body } = await get(world, pathOf(manifestUrl));
  return body
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => new URL(line, manifestUrl).href);
}

When("the player requests the master playlist", async function (this: SessionWorld) {
  this.result = await requestMaster(this);
});

Then("it lists the 360p and 720p variants", function (this: SessionWorld) {
  const names = [...this.lastResponse!.body.matchAll(/NAME="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(names, ["360p", "720p"]);
});

Then("each variant URL is bound to the session", function (this: SessionWorld) {
  const urls = this.result as string[];
  assert.equal(urls.length, 2);
  for (const url of urls) {
    assert.equal(new URL(url).searchParams.get("token"), this.session!.token);
  }
});

When("the player requests the 720p playlist", async function (this: SessionWorld) {
  const url = (await requestMaster(this)).find((item) => item.includes("/720p/"))!;
  this.generatedMediaPlaylist = (await get(this, pathOf(url))).body;
});

Then(
  "every key URI starts with {string} and carries the session token",
  function (this: SessionWorld, prefix: string) {
    const uris = [...this.generatedMediaPlaylist!.matchAll(/URI="([^"]+)"/g)].map((m) => m[1]!);
    assert.ok(uris.length > 0);
    for (const uri of uris) {
      assert.ok(uri.startsWith(prefix), uri);
      assert.equal(new URL(uri).searchParams.get("token"), this.session!.token);
    }
  },
);

When("the player requests any playlist", async function (this: SessionWorld) {
  const [variant] = await requestMaster(this);
  assert.equal(this.lastResponse!.headers.get("cache-control"), "no-store");
  await get(this, pathOf(variant!));
});

Given("the session has expired", async function (this: SessionWorld) {
  await expire(this);
});

// --- Embed page ---

When("the embed page of video {string} is requested", async function (this: SessionWorld, name: string) {
  const id = this.videoId(name);
  const res = await fetch(embedUrl(this, id, this.signToken(id)));
  this.lastResponse = { status: res.status, body: await res.text(), headers: res.headers };
});

// --- Limit of sessions per viewer ---

Given(
  /^the library allows (\d+) concurrent sessions? per viewer$/,
  async function (this: SessionWorld, limit: string) {
    await (await owner(this)).library.update({ maxConcurrentSessions: Number(limit) });
  },
);

async function startAsViewer(world: SessionWorld, viewer: string): Promise<void> {
  world.embedToken = world.signToken(world.videoId("v1"), { viewer });
  await exchangeToken(world, "v1");
}

Given(
  /^viewer "([^"]+)" has (\d+) active sessions?$/,
  async function (this: SessionWorld, viewer: string, count: string) {
    for (let i = 0; i < Number(count); i += 1) {
      await startAsViewer(this, viewer);
      assert.equal(this.lastError, undefined);
    }
  },
);

When("viewer {string} starts a third session", async function (this: SessionWorld, viewer: string) {
  // Someone else is not affected.
  await startAsViewer(this, `${viewer}-colleague`);
  assert.equal(this.lastError, undefined);
  await startAsViewer(this, viewer);
});

When(
  "the player of viewer {string} has not been heard of for 2 minutes",
  async function (this: SessionWorld, viewer: string) {
    await this.getPool().query(
      `UPDATE playback_sessions SET last_seen_at = now() - interval '2 minutes'
       WHERE library_id = $1 AND viewer_id = $2`,
      [this.library.row.id, viewer],
    );
  },
);

Then("viewer {string} can start another session", async function (this: SessionWorld, viewer: string) {
  const { sessionToken } = this.answer;
  await startAsViewer(this, viewer);
  assert.equal(this.lastError, undefined);
  assert.equal((await requestKey(this, "v1", this.answer.sessionToken)).status, 200);
  this.answer.sessionToken = sessionToken;
});

Then("the first session gets no more keys", async function (this: SessionWorld) {
  const { status, body } = await requestKey(this, "v1", this.answer.sessionToken);
  assert.equal(status, 429);
  assert.equal(JSON.parse(body).error.code, "too_many_sessions");
});

async function openTab(world: SessionWorld): Promise<Page> {
  world.context ??= await world.newBrowserContext();
  const page = await world.context.newPage();
  const src = embedUrl(world, world.videoId("v1"), world.signToken(world.videoId("v1")));
  src.searchParams.set("lang", "en");
  await page.route(`${world.pageOrigin}/**`, (route) =>
    route.fulfill({ contentType: "text/html", body: IFRAME.replace("{src}", src.href) }),
  );
  await page.goto(`${world.pageOrigin}/lesson`);
  return page;
}
const playerIn = (page: Page) => page.frameLocator("#player-frame");

Given("viewer {string} has video {string} open in one tab", async function (this: SessionWorld, _viewer: string, _video: string) {
  this.tabs = [await openTab(this)];
  await playerIn(this.tabs[0]!).getByRole("button", { name: "Play" }).first().waitFor();
});

When("viewer {string} opens video {string} in a second tab", async function (this: SessionWorld, _viewer: string, _video: string) {
  this.tabs.push(await openTab(this));
});

Then("the second tab says that they already watch in another place", async function (this: SessionWorld) {
  await playerIn(this.tabs[1]!).getByText("already watching in other places").waitFor();
});

When("they close the first tab and try again in the second one", async function (this: SessionWorld) {
  await this.tabs[0]!.goto("about:blank");
  await playerIn(this.tabs[1]!).getByRole("button", { name: "Try again" }).click();
});

Then("the second tab plays the video", async function (this: SessionWorld) {
  const player = playerIn(this.tabs[1]!);
  await player.getByRole("button", { name: "Play" }).first().click();
  await waitFor("the video to play", () =>
    player.locator("video").evaluate((video: HTMLVideoElement) => video.currentTime > 0.5),
  );
});

// --- Embed secrets ---

/** Someone who may change the settings of the library. */
async function owner(world: SessionWorld): Promise<OpenVodClient> {
  if (!world.owner) {
    const email = `owner-${Date.now()}@example.com`;
    await signInAs(world, email, "owner");
    world.owner = clientFor(world, world.sessions.get(email)!, world.library.row.slug);
  }
  return world.owner;
}

Given("the library has an embed secret with key ID {string}", async function (this: SessionWorld, kid: string) {
  const { library } = await owner(this);
  const [first] = await library.embedSecrets();
  await library.addEmbedSecret({ kid });
  await library.retireEmbedSecret(first!.kid);
});

/** Kept after it is retired, as an attacker or a forgotten server would. */
const knownSecrets = new WeakMap<SessionWorld, Map<string, string>>();

When("an owner adds a new embed secret with key ID {string}", async function (this: SessionWorld, kid: string) {
  const { library } = await owner(this);
  await this.attempt(() => library.addEmbedSecret({ kid }));
  knownSecrets.set(
    this,
    new Map((await library.embedSecrets()).map((entry) => [entry.kid, entry.secret])),
  );
});

When("an owner retires {string}", async function (this: SessionWorld, kid: string) {
  const { library } = await owner(this);
  await this.attempt(() => library.retireEmbedSecret(kid));
});

async function exchangeSignedWith(world: SessionWorld, kid: string): Promise<void> {
  world.embedToken = signEmbedToken({
    claims: { vid: world.videoId("v1"), sub: "u-42", exp: Math.floor(Date.now() / 1000) + 3600 },
    kid,
    secret: knownSecrets.get(world)!.get(kid)!,
  });
  await exchangeToken(world, "v1");
}

Then(
  "embed tokens signed with {string} or {string} are both accepted",
  async function (this: SessionWorld, first: string, second: string) {
    for (const kid of [first, second]) {
      await exchangeSignedWith(this, kid);
      assert.equal(this.lastError, undefined);
    }
  },
);

Then(
  "embed tokens signed with {string} are refused with error {string}",
  async function (this: SessionWorld, kid: string, code: string) {
    await exchangeSignedWith(this, kid);
    assert.equal(this.lastError?.code, code);
    await exchangeSignedWith(this, "k2");
    assert.equal(this.lastError, undefined);
  },
);
