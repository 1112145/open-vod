import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { type Browser, devices, firefox } from "playwright";
import { openHostPage, pressPlay, useSharedVideo } from "../../support/playback.js";
import { newContext } from "../hooks.js";
import type { OpenVodWorld } from "../world.js";

interface PlatformWorld extends OpenVodWorld {
  otherBrowser?: Browser;
}

After(async function (this: PlatformWorld) {
  await this.otherBrowser?.close();
});

Given(/^a viewer on (.+)$/, async function (this: PlatformWorld, platform: string) {
  switch (platform) {
    case "Chrome desktop":
      return;
    case "Chrome on Android":
      // The engine and touch layout of a phone; decoding still happens on this computer.
      this.newBrowserContext = () => newContext(devices["Pixel 7"]);
      return;
    case "Firefox desktop":
      this.otherBrowser = await firefox.launch({
        firefoxUserPrefs: { "network.lna.enabled": false, "network.lna.blocking": false },
      });
      this.newBrowserContext = () => this.otherBrowser!.newContext();
      return;
    default:
      // Safari only exists on Apple devices. docs/compatibility.md says how to check it by hand.
      this.log(`${platform} needs an Apple device`);
      return "skipped";
  }
});

When("the viewer plays an AES-128 protected video", async function (this: PlatformWorld) {
  await openHostPage(this, await useSharedVideo(this, "v1", { seconds: 60 }));
  await pressPlay(this);
  await this.waitForPlayback("the video to play", (state) => state.time > 1 && state.width > 0);
});

Then(/^the video plays through (.+)$/, async function (this: PlatformWorld, engine: string) {
  const expected = { "hls.js on MSE": "hls.js", "native HLS": "native" }[engine];
  assert.equal(await this.player.locator("#player").getAttribute("data-engine"), expected);
});
