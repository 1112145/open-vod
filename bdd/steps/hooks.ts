import { After, Before, setDefaultTimeout } from "@cucumber/cucumber";
import { chromium } from "playwright";
import type { OpenVodWorld } from "./world.js";

setDefaultTimeout(30_000);

Before({ tags: "@e2e" }, async function (this: OpenVodWorld) {
  this.browser = await chromium.launch({
    headless: process.env.HEADLESS !== "false",
  });
  this.context = await this.browser.newContext();
  this.page = await this.context.newPage();
  this.pageErrors = [];
  this.page.on("pageerror", (error) => {
    this.pageErrors.push(error.message);
  });
});

After({ tags: "@e2e" }, async function (this: OpenVodWorld) {
  await this.page?.close();
  await this.context?.close();
  await this.browser?.close();
});

After(async function (this: OpenVodWorld) {
  await this.stopApiProcess();
  await this.stopLocalMediaServer();
  if (this.scaledWorkers) {
    this.runCompose(["up", "-d", "--scale", "worker=1", "--no-recreate", "worker"]);
    this.scaledWorkers = false;
  }
  await this.cleanupResources();
  if (this.postgresStopped) {
    this.runCompose(["start", "postgres"]);
    this.postgresStopped = false;
    await this.waitForReady();
    this.runCompose(["run", "--rm", "--no-deps", "migrate"]);
    this.runCompose(["restart", "worker"]);
    await this.waitForProcessingReady();
    await this.cleanupResources();
  }
});
