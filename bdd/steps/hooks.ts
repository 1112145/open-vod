import { After, AfterAll, Before, setDefaultTimeout } from "@cucumber/cucumber";
import { type Browser, type BrowserContextOptions, chromium } from "playwright";
import { dropTemplate, forgetTemplate } from "../support/databases.js";
import type { OpenVodWorld } from "./world.js";

setDefaultTimeout(120_000);

let browser: Browser | undefined;

/** One browser for the whole run; every scenario gets a context of its own. */
async function launchBrowser(): Promise<Browser> {
  browser ??= await chromium.launch({
    headless: process.env.HEADLESS !== "false",
    // The full browser, not the headless shell: it is the one that plays H.264.
    channel: "chromium",
    args: [
      "--autoplay-policy=no-user-gesture-required",
      // Host pages pretend to be https://learn.example.com and embed the player from localhost,
      // which browsers otherwise treat as a public site that reaches into a private network.
      "--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWarn,BlockInsecurePrivateNetworkRequests",
    ],
  });
  return browser;
}

export async function newContext(options: BrowserContextOptions = {}) {
  const context = await (await launchBrowser()).newContext({
    viewport: { width: 1100, height: 760 },
    ...options,
  });
  context.setDefaultTimeout(15_000);
  return context;
}

Before(function (this: OpenVodWorld) {
  this.newBrowserContext = () => newContext();
});

After(async function (this: OpenVodWorld, { result, pickle }) {
  if (result?.status === "FAILED" && this.page) {
    this.attach(await this.page.screenshot().catch(() => Buffer.alloc(0)), "image/png");
    // On the console, because the progress format shows neither attachments nor logs.
    const text = await this.page.innerText("body", { timeout: 1000 }).catch(() => "");
    console.error(
      [
        `\n"${pickle.name}" failed at ${this.page.url()}`,
        text.replace(/\s+/g, " ").slice(0, 500),
        `Browser errors: ${this.pageErrors.join("; ") || "none"}`,
        `Failed requests: ${this.failedRequests.slice(0, 3).join("; ") || "none"}`,
      ].join("\n"),
    );
  }
  await this.context?.close();
  for (const cleanup of this.cleanups.reverse()) await cleanup();
  await this.closeDashboardProxy();
  await this.stopApiProcess();
  await this.stopLocalMediaServer();
  await this.provider?.stop();
  if (this.scaledWorkers) {
    await this.runCompose(["up", "-d", "--scale", "worker=1", "--no-recreate", "worker"]);
    this.scaledWorkers = false;
  }
  await this.cleanupResources();
  if (this.postgresStopped) {
    // The test database lives in memory, so it comes back empty: the API and the worker have to
    // start again to create the default library and the queues.
    await this.runCompose(["up", "-d", "--no-deps", "--wait", "postgres"]);
    this.postgresStopped = false;
    forgetTemplate();
    await this.runCompose(["run", "--rm", "--no-deps", "migrate"]);
    await this.runCompose(["restart", "api", "worker"]);
    await this.waitForReady();
    await this.waitForProcessingReady();
    await this.cleanupResources();
  }
});

AfterAll(async function () {
  await browser?.close();
  await dropTemplate();
});
