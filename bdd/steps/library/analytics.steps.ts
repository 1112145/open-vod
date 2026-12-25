import assert from "node:assert/strict";
import { type DataTable, Given, Then, When } from "@cucumber/cucumber";
import type { WatchStats } from "@open-vod/sdk";
import { openDashboard, signIn, signInAs } from "../../support/accounts.js";
import { openHostPage, pressPlay, sendToPlayer } from "../../support/playback.js";
import { createReadyVideo, findVersion, runMaintenanceJob } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

interface AnalyticsWorld extends OpenVodWorld {
  /** The video that "its" is about. */
  statsVideo: string;
}

const EDITOR = "analytics-editor@example.com";
const MB = 1e6;
const day = (daysAgo: number): string =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

async function totals(world: AnalyticsWorld, video: string): Promise<WatchStats> {
  world.statsVideo = video;
  return (await world.client.videos.analytics(world.videoId(video))).totals;
}

/** Players report while they go on, so the numbers can come a moment later. */
async function waitForTotals(
  world: AnalyticsWorld,
  what: string,
  check: (stats: WatchStats) => boolean,
): Promise<void> {
  let last: WatchStats | undefined;
  await waitFor(what, async () => check((last = await totals(world, world.statsVideo))), {
    timeoutMs: 10_000,
  }).catch((error: Error) => assert.fail(`${error.message}: ${JSON.stringify(last)}`));
}

const progress = (world: AnalyticsWorld, body: object): Promise<Response> =>
  fetch(`${world.apiUrl}/play/sessions/progress`, {
    method: "POST",
    body: JSON.stringify({
      sessionToken: world.session!.token,
      video: world.videoId(world.statsVideo),
      loadedBytes: null,
      height: null,
      ...body,
    }),
  });

async function startAppSession(world: AnalyticsWorld, video: string, secondsAgo = 0): Promise<void> {
  world.statsVideo = video;
  world.session = await world.client.videos.createPlaybackSession(world.videoId(video), {
    viewerId: "app-user",
  });
  await world.getPool().query(
    "UPDATE playback_sessions SET created_at = created_at - make_interval(secs => $2) WHERE id = $1",
    [world.session.id, secondsAgo],
  );
}

const loadFirstKey = async (world: AnalyticsWorld): Promise<void> => {
  const id = world.videoId(world.statsVideo);
  const res = await fetch(`${world.apiUrl}/keys/${id}/0?token=${world.session!.token}`);
  assert.equal(res.status, 200);
};

Given("a library with a ready video {string}", async function (this: AnalyticsWorld, name: string) {
  await this.createLibrary();
  await this.allowOrigins(this.pageOrigin);
  await createReadyVideo(this, name, { seconds: 60 });
  this.statsVideo = name;
});

When(
  "a viewer watches {string} for {int} seconds and pauses",
  async function (this: AnalyticsWorld, video: string, seconds: number) {
    await openHostPage(this, this.videoId(video));
    await pressPlay(this);
    await this.waitForPlayback("the video to play", ({ time }) => time >= seconds);
    await sendToPlayer(this, "pause");
  },
);

When(
  "the viewer goes on for {int} seconds and closes the page",
  async function (this: AnalyticsWorld, seconds: number) {
    const before = (await this.playbackState()).time;
    await sendToPlayer(this, "play");
    await this.waitForPlayback("the video to go on", ({ time }) => time >= before + seconds);
    await this.page!.goto("about:blank");
  },
);

When(
  "a viewer opens the page with {string} and does not play it",
  async function (this: AnalyticsWorld, video: string) {
    await openHostPage(this, this.videoId(video));
    await this.player.getByRole("button", { name: "Play" }).first().waitFor();
    await this.page!.waitForTimeout(2000);
    await this.page!.goto("about:blank");
  },
);

When(
  "an editor plays the preview of {string} for {int} seconds",
  async function (this: AnalyticsWorld, video: string, seconds: number) {
    await signInAs(this, EDITOR, "editor");
    const page = await openDashboard(this, {
      session: await signIn(this, EDITOR),
      path: `/libraries/${this.library.row.slug}/videos/${this.videoId(video)}`,
    });
    const player = page.frameLocator('iframe[title="Preview"]');
    await player.getByRole("button", { name: "Play" }).first().click();
    const seen = await waitFor("the preview to play", async () => {
      const time = await player.locator("video").evaluate((el) => (el as HTMLVideoElement).currentTime);
      return time >= seconds && time;
    });
    assert.ok(seen >= seconds);
    const reported = page.waitForResponse((res) => res.url().endsWith("/play/sessions/progress"));
    await player.locator("video").evaluate((el) => (el as HTMLVideoElement).pause());
    assert.equal((await reported).status(), 204);
  },
);

Then(
  /^"([^"]*)" (?:still )?has (\d+) views? (?:today|in the last (\d+) days)$/,
  async function (this: AnalyticsWorld, video: string, views: string, days?: string) {
    const { totals: found } = await this.client.videos.analytics(this.videoId(video), {
      from: day(Number(days ?? 1) - 1),
    });
    this.statsVideo = video;
    assert.equal(found.views, Number(views));
  },
);

Then("its watch time is about {int} seconds", async function (this: AnalyticsWorld, seconds: number) {
  await waitForTotals(this, `${seconds} seconds of watch time`, ({ watchedSeconds }) =>
    Math.abs(watchedSeconds - seconds) <= 1.5,
  );
});

Then("its watch time is at most {int} seconds", async function (this: AnalyticsWorld, seconds: number) {
  const { watchedSeconds } = await totals(this, this.statsVideo);
  assert.ok(watchedSeconds > 0 && watchedSeconds <= seconds + 1, `${watchedSeconds} s`);
});

Then("its data is what the player loaded", async function (this: AnalyticsWorld) {
  const loaded = await this.player.locator("video").evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter(({ name }) => /\.ts(\?|$)/.test(name)).length,
  );
  assert.ok(loaded > 0);
  // Every segment of the short clip is in the buffer by now, so no more than that can be loaded.
  const version = await findVersion(this, this.videoId(this.statsVideo));
  const largest = Math.max(...version.renditions.map(({ bandwidth }) => bandwidth));
  const { loadedBytes } = await totals(this, this.statsVideo);
  assert.ok(loadedBytes > 10_000 && loadedBytes < (largest / 8) * 6 * loaded, `${loadedBytes} bytes`);
});

Then("its data is at most {int} MB", async function (this: AnalyticsWorld, amount: number) {
  const { loadedBytes } = await totals(this, this.statsVideo);
  assert.ok(loadedBytes > 0 && loadedBytes <= amount * MB, `${loadedBytes} bytes`);
});

Then("its data is {int} MB", async function (this: AnalyticsWorld, amount: number) {
  assert.equal((await totals(this, this.statsVideo)).loadedBytes, amount * MB);
});

Then(
  "its data is that of {int} seconds in {word}",
  async function (this: AnalyticsWorld, seconds: number, name: string) {
    const version = await findVersion(this, this.videoId(this.statsVideo));
    const rendition = version.renditions.find((item) => item.name === name)!;
    const { loadedBytes } = await totals(this, this.statsVideo);
    assert.equal(Math.round(loadedBytes), Math.round((seconds * rendition.averageBandwidth) / 8));
  },
);

Given("a session of an app for {string}", async function (this: AnalyticsWorld, video: string) {
  await startAppSession(this, video);
});

Given(
  "a session of an app for {string} that started {int} seconds ago",
  async function (this: AnalyticsWorld, video: string, seconds: number) {
    await startAppSession(this, video, seconds);
  },
);

When("the app loads the first key twice", async function (this: AnalyticsWorld) {
  await loadFirstKey(this);
  await loadFirstKey(this);
});

When(
  /^the app reports (\d+) seconds of watch time (?:in (\d+)p )?without the amount of data$/,
  async function (this: AnalyticsWorld, seconds: string, height?: string) {
    const body = { watchedSeconds: Number(seconds), height: height ? Number(height) : null };
    assert.equal((await progress(this, body)).status, 204);
  },
);

When(
  "the app reports {int} seconds of watch time and {int} MB of data",
  async function (this: AnalyticsWorld, watchedSeconds: number, amount: number) {
    const res = await progress(this, { watchedSeconds, loadedBytes: amount * MB });
    assert.equal(res.status, 204);
  },
);

Given("these numbers were counted:", async function (this: AnalyticsWorld, table: DataTable) {
  for (const row of table.hashes()) {
    const name = row.video!;
    if (!this.videos.has(name)) {
      this.videos.set(name, (await this.client.videos.create({ title: name })).id);
    }
    await this.getPool().query(
      `INSERT INTO video_daily_stats (video_id, library_id, day, views, watched_seconds, loaded_bytes)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        ...[this.videoId(name), this.library.row.id, day(Number(row["days ago"]))],
        ...[Number(row.views), Number(row["watched seconds"]), Number(row["data MB"]) * MB],
      ],
    );
  }
});

const isLibraryStats = (world: OpenVodWorld) =>
  world.result as Awaited<ReturnType<OpenVodWorld["client"]["library"]["analytics"]>>;

When(
  "a full API key asks for the analytics of the last {int} days",
  async function (this: AnalyticsWorld, days: number) {
    this.result = await this.client.library.analytics({ from: day(days - 1) });
  },
);

Then(
  "the library has {int} views, {int} seconds and {int} MB",
  function (this: AnalyticsWorld, views: number, watchedSeconds: number, amount: number) {
    assert.deepEqual(isLibraryStats(this).totals, { views, watchedSeconds, loadedBytes: amount * MB });
  },
);

Then("there is a number for each of the {int} days", function (this: AnalyticsWorld, count: number) {
  const expected = Array.from({ length: count }, (_, index) => day(count - 1 - index));
  assert.deepEqual(isLibraryStats(this).days.map((item) => item.day), expected);
});

Then(
  "the most viewed videos are {string} and {string}",
  function (this: AnalyticsWorld, first: string, second: string) {
    assert.deepEqual(isLibraryStats(this).videos.map(({ title }) => title), [first, second]);
  },
);

Then(
  "sorted by watch time they are {string} and {string}",
  async function (this: AnalyticsWorld, first: string, second: string) {
    const { videos } = await this.client.library.analytics({ from: day(6), sort: "watchedSeconds" });
    assert.deepEqual(videos.map(({ title }) => title), [first, second]);
  },
);

When(
  "a full API key asks for the analytics from {string} to {string}",
  async function (this: AnalyticsWorld, from: string, to: string) {
    await this.attempt(() => this.client.library.analytics({ from, to }));
  },
);

Then("the request is refused with {string}", function (this: AnalyticsWorld, code: string) {
  assert.equal(this.lastError?.code, code);
});

Given(
  "{string} was played in a session that ended {int} days ago",
  async function (this: AnalyticsWorld, video: string, days: number) {
    await startAppSession(this, video);
    await loadFirstKey(this);
    await this.getPool().query(
      "UPDATE playback_sessions SET expires_at = now() - make_interval(days => $2) WHERE id = $1",
      [this.session!.id, days],
    );
  },
);

When("the maintenance job has deleted that session", async function (this: AnalyticsWorld) {
  await runMaintenanceJob(this);
  const res = await this.getPool().query("SELECT 1 FROM playback_sessions WHERE id = $1", [
    this.session!.id,
  ]);
  assert.equal(res.rowCount, 0);
});

Then("{string} still has {int} view", async function (this: AnalyticsWorld, video: string, views: number) {
  assert.equal((await totals(this, video)).views, views);
});

Given("another library with an API key", async function (this: AnalyticsWorld) {
  await this.createLibrary("Other");
});

When("that key asks for the analytics of {string}", async function (this: AnalyticsWorld, video: string) {
  await this.attempt(() => this.client.videos.analytics(this.videoId(video)));
});

// --- Dashboard ---

Given("an editor is signed in to the dashboard", async function (this: AnalyticsWorld) {
  await signInAs(this, EDITOR, "editor");
  await openDashboard(this, {
    session: await signIn(this, EDITOR),
    path: `/libraries/${this.library.row.slug}/videos`,
  });
});

When("they open {string}", async function (this: AnalyticsWorld, page: string) {
  await this.page!.getByRole("navigation").getByRole("link", { name: page }).click();
});

const expectTotal = async (world: AnalyticsWorld, measure: string, text: string): Promise<void> => {
  const total = world.page!.getByTestId(`total-${measure}`);
  await total.getByText(text, { exact: true }).waitFor();
};

Then(
  /^they see ([\d,]+) views(?:, (.+) of watch time and (.+) of data)?$/,
  async function (this: AnalyticsWorld, views: string, watchTime?: string, data?: string) {
    await expectTotal(this, "views", views);
    if (watchTime) await expectTotal(this, "watchedSeconds", watchTime);
    if (data) await expectTotal(this, "loadedBytes", data);
  },
);

Then("{string} comes first in the list of videos", async function (this: AnalyticsWorld, name: string) {
  assert.match(await this.page!.getByTestId("video-stats").first().innerText(), new RegExp(`^${name}`));
});

When("they choose the last {int} days", async function (this: AnalyticsWorld, days: number) {
  await this.page!.getByLabel("Period").selectOption({ label: `Last ${days} days` });
});

When("they open {string} from the list", async function (this: AnalyticsWorld, name: string) {
  await this.page!.getByTestId("video-stats").getByRole("link", { name }).click();
});

Then("its page shows {int} views", async function (this: AnalyticsWorld, views: number) {
  await this.page!.getByRole("region", { name: "Analytics" }).waitFor();
  await expectTotal(this, "views", String(views));
});
