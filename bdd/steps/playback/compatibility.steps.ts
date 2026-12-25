import assert from "node:assert/strict";
import { After, AfterAll, Given, Then, When } from "@cucumber/cucumber";
import { uuidv7 } from "@open-vod/core";
import { type Browser, type BrowserContext, devices, firefox } from "playwright";
import { useSharedVideo } from "../../support/playback.js";
import { startSite } from "../../support/site.js";
import {
  closeDevices,
  forwardAndroidPort,
  openChromeOnAndroid,
  openSafari,
  playwrightViewer,
  type Viewer,
} from "../../support/viewers.js";
import { sleep, waitFor } from "../../support/wait.js";
import { newContext } from "../hooks.js";
import { type OpenVodWorld, type PlaybackState, readPlaybackState } from "../world.js";

interface PlatformWorld extends OpenVodWorld {
  viewer: Viewer;
  site: string;
  openedAt: number;
  tokenExpiresAt: number;
  /** Seconds of video that were shown, and seconds that went by. */
  watched: number;
  elapsed: number;
  failedStarts: string[];
  strictMode?: boolean;
  otherBrowser?: Browser;
}

/** The window of the site, with what its script adds. */
type SiteWindow = Window & {
  events: { event: string }[];
  send(method: string, value?: unknown): void;
};

After(async function (this: PlatformWorld, { result }) {
  if (result?.status === "FAILED" && this.viewer && !this.page) {
    this.attach(await this.viewer.screenshot().catch(() => Buffer.alloc(0)), "image/png");
  }
  await this.otherBrowser?.close();
});

AfterAll({ timeout: 120_000 }, closeDevices);

const { ANDROID_SERIAL } = process.env;

/** The browser that a row of the matrix talks about, or null when this computer cannot have it. */
async function openViewer(world: PlatformWorld, platform: string): Promise<Viewer | null> {
  const use = async (open: () => Promise<BrowserContext>): Promise<Viewer> => {
    world.newBrowserContext = open;
    return playwrightViewer(await world.openPage());
  };
  switch (platform) {
    case "Chrome desktop":
      return use(() => newContext());
    case "Firefox desktop":
      world.otherBrowser = await firefox.launch();
      return use(() => world.otherBrowser!.newContext());
    case "Chrome on Android": {
      // Without a device: the engine and touch layout of a phone, but the decoder of this computer.
      if (!ANDROID_SERIAL) return use(() => newContext(devices["Pixel 7"]));
      const viewer = await use(() => openChromeOnAndroid(ANDROID_SERIAL));
      for (const url of [world.apiUrl, world.playerUrl, world.mediaUrl]) {
        await forwardAndroidPort(ANDROID_SERIAL, url);
      }
      return {
        ...viewer,
        open: async (url) => {
          await forwardAndroidPort(ANDROID_SERIAL, url);
          await viewer.open(url);
        },
      };
    }
    default:
      if (process.platform !== "darwin") return null;
      // A simulator that starts leaves little of the computer for FFmpeg, so the video comes first.
      await useLesson(world);
      return openSafari(platform);
  }
}

// A simulator takes minutes to boot for the first time.
Given(/^a viewer on (.+)$/, { timeout: 1_200_000 }, async function (
  this: PlatformWorld,
  platform: string,
) {
  const viewer = await openViewer(this, platform);
  if (!viewer) {
    this.log(`${platform} needs a Mac`);
    return "skipped";
  }
  this.viewer = viewer;
  this.playbackState = () => viewer.inPlayer(readPlaybackState);
  return undefined;
});

const isPlaying = (state: PlaybackState): boolean =>
  !state.paused && state.time > 0.5 && state.width > 0;

/** The video that every scenario here watches. */
function useLesson(world: PlatformWorld): Promise<string> {
  return useSharedVideo(
    world,
    "v1",
    { seconds: 300, renditions: ["360p", "720p", "1080p"] },
    { strictMode: world.strictMode },
  );
}

/** Serves a page that embeds the video, on a site that may do so or on one that may not. */
async function openPage(
  world: PlatformWorld,
  { isAllowed = true, expiresIn = 3600 } = {},
): Promise<void> {
  const id = await useLesson(world);
  // The player remembers where each viewer stopped, so every scenario has a viewer of its own.
  world.site = await startSite(world, id, { viewer: uuidv7(), expiresIn });
  await world.allowOrigins(world.pageOrigin, ...(isAllowed ? [world.site] : []));
  world.openedAt = Date.now();
  await world.viewer.open(world.site);
}

async function watch(world: PlatformWorld, expiresIn?: number): Promise<void> {
  await openPage(world, expiresIn === undefined ? {} : { expiresIn });
  await world.viewer.press("Play");
  await world.waitForPlayback("the video to play", isPlaying);
}

/** "4 minutes 55 seconds" in seconds. */
function toSeconds(text: string): number {
  const amount = (unit: string): number => Number(new RegExp(`(\\d+) ${unit}`).exec(text)?.[1] ?? 0);
  return amount("minute") * 60 + amount("second");
}

function jumpTo(world: PlatformWorld, seconds: number): Promise<void> {
  return world.viewer.inSite(
    (target) => (window as unknown as SiteWindow).send("setCurrentTime", target),
    seconds,
  );
}

When("the viewer plays an AES-128 protected video", async function (this: PlatformWorld) {
  await watch(this);
});

When("the viewer plays the video in strict mode", async function (this: PlatformWorld) {
  this.strictMode = true;
  await watch(this);
});

When("the viewer opens the video in strict mode", async function (this: PlatformWorld) {
  this.strictMode = true;
  await openPage(this);
});

Then(
  "the player explains that this device cannot play protected video",
  async function (this: PlatformWorld) {
    await waitFor("the message", () =>
      this.viewer.inPlayer(() => document.body.innerText.includes("cannot play protected video")),
    );
  },
);

Then(/^the video plays through (.+)$/, async function (this: PlatformWorld, engine: string) {
  const expected = { "hls.js on MSE": "hls.js", "native HLS": "native" }[engine];
  assert.equal(
    await this.viewer.inPlayer(() => document.getElementById("player")!.dataset.engine),
    expected,
  );
});

Then("the watermark is over the picture", async function (this: PlatformWorld) {
  const { text, isInside } = await this.viewer.inPlayer(() => {
    const element = document.querySelector<HTMLElement>("[data-testid=watermark]")!;
    const mark = element.getBoundingClientRect();
    const video = document.querySelector("video")!.getBoundingClientRect();
    return {
      text: element.innerText,
      isInside:
        mark.width > 0 &&
        mark.left >= video.left &&
        mark.right <= video.right &&
        mark.top >= video.top &&
        mark.bottom <= video.bottom,
    };
  });
  assert.equal(text, "u42@example.com");
  assert.ok(isInside);
});

When(
  "the viewer opens the page and presses play {int} times",
  { timeout: 300_000 },
  async function (this: PlatformWorld, times: number) {
    this.failedStarts = [];
    for (let number = 1; number <= times; number++) {
      await watch(this).catch((error: Error) => this.failedStarts.push(`${number}: ${error.message}`));
    }
  },
);

Then("the video started every time", function (this: PlatformWorld) {
  assert.deepEqual(this.failedStarts, []);
});

Given("the viewer is watching a video of 5 minutes", async function (this: PlatformWorld) {
  await watch(this);
});

When(/^the viewer jumps to (.+)$/, async function (this: PlatformWorld, position: string) {
  await jumpTo(this, toSeconds(position));
});

Then(/^the video goes on from (.+)$/, async function (this: PlatformWorld, position: string) {
  const target = toSeconds(position);
  const { time } = await this.waitForPlayback(
    `the video to play from ${position}`,
    (state) => isPlaying(state) && state.time > target - 1 && state.time < target + 15,
  );
  await this.waitForPlayback("the video to move on", (state) => state.time > time + 1);
});

Then("the site is told that the video has ended", async function (this: PlatformWorld) {
  await waitFor(
    'the "ended" event',
    () =>
      this.viewer.inSite(() =>
        (window as unknown as SiteWindow).events.some((item) => item.event === "ended"),
      ),
    { timeoutMs: 30_000 },
  );
});

Given(
  "the viewer is watching a video of 5 minutes with a token that expires in {int} seconds",
  async function (this: PlatformWorld, expiresIn: number) {
    await watch(this, expiresIn);
    this.tokenExpiresAt = this.openedAt + expiresIn * 1000;
  },
);

When("the token has expired", async function (this: PlatformWorld) {
  const [before, startedAt] = [await this.playbackState(), Date.now()];
  await sleep(this.tokenExpiresAt + 3_000 - Date.now());
  const after = await this.playbackState();
  this.watched = after.time - before.time;
  this.elapsed = (Date.now() - startedAt) / 1000;
});

Then("the video has not stopped", function (this: PlatformWorld) {
  const difference = Math.abs(this.elapsed - this.watched);
  assert.ok(difference < 2, `${this.watched} s of video in ${this.elapsed} s`);
});

Given("the viewer stopped a video of 5 minutes at 2 minutes", async function (this: PlatformWorld) {
  await watch(this);
  await jumpTo(this, 119);
  await this.waitForPlayback("2 minutes", (state) => isPlaying(state) && state.time >= 120);
  await this.viewer.press("Pause");
  await this.waitForPlayback("the video to stop", (state) => state.paused);
});

When(
  "the viewer opens the page again and presses play",
  async function (this: PlatformWorld) {
    await this.viewer.open(this.site);
    await this.viewer.press("Play");
  },
);

When(
  "the viewer opens a page of a site that is not allowed to embed the video",
  async function (this: PlatformWorld) {
    await openPage(this, { isAllowed: false });
  },
);

Then("the player does not appear", async function (this: PlatformWorld) {
  // More than it takes to appear on a site that is allowed.
  await sleep(5_000);
  assert.equal(await this.viewer.showsPlayer(), false);
});

When(
  "an owner allows that site and the viewer opens the page again",
  async function (this: PlatformWorld) {
    await this.allowOrigins(this.pageOrigin, this.site);
    await this.viewer.open(this.site);
  },
);

Then("the player appears", async function (this: PlatformWorld) {
  await waitFor("the player to appear", () => this.viewer.showsPlayer(), { timeoutMs: 15_000 });
});

Given("the viewer is watching a video of 5 minutes with captions", async function (this: PlatformWorld) {
  const id = await useLesson(this);
  await this.client.videos.setCaptions(id, "en", {
    content: "WEBVTT\n\n00:00.000 --> 02:00.000\nFirst part\n\n02:00.000 --> 05:00.000\nSecond part\n",
  });
  await watch(this);
});

When("the viewer turns captions on", async function (this: PlatformWorld) {
  await this.viewer.inPlayer(
    () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "c", cancelable: true })),
  );
});

Then(/^the player shows the captions of (that moment|3 minutes)$/, async function (
  this: PlatformWorld,
  moment: string,
) {
  const text = moment === "that moment" ? "First part" : "Second part";
  await waitFor(`"${text}"`, () =>
    this.viewer.inPlayer(
      (expected) => document.querySelector<HTMLElement>(".captions")?.innerText.trim() === expected,
      text,
    ),
  );
});
