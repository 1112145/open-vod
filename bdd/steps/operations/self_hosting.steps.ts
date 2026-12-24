import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Given, Then, When } from "@cucumber/cucumber";
import { useDefaultLibrary } from "../../support/accounts.js";
import { makeClip } from "../../support/media.js";
import { openHostPage, pressPlay } from "../../support/playback.js";
import { repoRoot, runDocker } from "../../support/stack.js";
import { createReadyVideo, uploadVideo, waitForVersion } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

interface SelfHostingWorld extends OpenVodWorld {
  envFile: string;
  startedAt: number;
}

Given("a machine with Docker and Docker Compose", function () {
  // Verified by the Compose test runner before scenario execution.
});

Given("the API is running", async function (this: OpenVodWorld) {
  await this.waitForReady();
});

When("Postgres becomes unreachable", async function (this: OpenVodWorld) {
  await this.runCompose(["stop", "postgres"]);
  this.postgresStopped = true;
});

Then("{string} still answers {int}", async function (this: OpenVodWorld, path: string, expectedStatus: number) {
  const res = await fetch(`${this.apiUrl}${path}`);
  assert.equal(res.status, expectedStatus);
});

Then("{string} answers {int}", async function (this: OpenVodWorld, path: string, expectedStatus: number) {
  const res = await fetch(`${this.apiUrl}${path}`);
  assert.equal(res.status, expectedStatus);
});

When("{string} is scraped", async function (this: OpenVodWorld, path: string) {
  const res = await fetch(`${this.apiUrl}${path}`);
  const body = await res.text();
  this.lastResponse = {
    status: res.status,
    body,
    headers: res.headers,
  };
});

Then(
  "it exposes queued jobs, job durations, failed jobs, key requests and rejected tokens",
  function (this: OpenVodWorld) {
    assert.ok(this.lastResponse, "Expected /metrics response to be captured");
    assert.equal(this.lastResponse.status, 200);
    for (const metric of [
      "openvod_queued_jobs",
      "openvod_job_duration_seconds",
      "openvod_failed_jobs_total",
      "openvod_key_requests_total",
      "openvod_rejected_tokens_total",
    ]) {
      assert.ok(
        this.lastResponse.body.includes(metric),
        `Expected metrics output to include "${metric}"`,
      );
    }
  },
);

// --- Quickstart ---

const QUICKSTART_PORTS = {
  POSTGRES_PORT: "35432",
  GARAGE_S3_PORT: "33900",
  GARAGE_WEB_PORT: "33902",
  GARAGE_ADMIN_PORT: "33903",
  API_PORT: "33000",
  DASHBOARD_PORT: "35173",
  PLAYER_PORT: "35174",
};
const local = (port: keyof typeof QUICKSTART_PORTS): string =>
  `http://localhost:${QUICKSTART_PORTS[port]}`;

/** The quickstart of the README next to the test stack: another project, on other ports. */
function runQuickstart(world: SelfHostingWorld, args: string[]): Promise<string> {
  return runDocker(
    ["compose", "-p", "open-vod-quickstart", "--env-file", world.envFile, "--profile", "local-s3", ...args],
    {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ...QUICKSTART_PORTS,
      PUBLIC_API_URL: local("API_PORT"),
      PUBLIC_DASHBOARD_URL: local("DASHBOARD_PORT"),
      PUBLIC_PLAYER_URL: local("PLAYER_PORT"),
      S3_PUBLIC_ENDPOINT: local("GARAGE_S3_PORT"),
      CDN_BASE_URL: local("GARAGE_WEB_PORT"),
    },
    join(repoRoot, "deploy/compose"),
  );
}

When("the operator copies the example environment file", async function (this: SelfHostingWorld) {
  const folder = await mkdtemp(join(tmpdir(), "open-vod-quickstart-"));
  this.cleanups.push(() => rm(folder, { recursive: true }));
  this.envFile = join(folder, ".env");
  await copyFile(join(repoRoot, "deploy/compose/.env.example"), this.envFile);
});

When(
  "starts Docker Compose with the {string} profile",
  { timeout: 300_000 },
  async function (this: SelfHostingWorld, profile: string) {
    assert.equal(profile, "local-s3");
    this.cleanups.push(async () => {
      // Connections to a database that goes away would raise errors later on.
      await this.cleanupResources();
      await runQuickstart(this, ["down", "-v"]);
    });
    this.startedAt = Date.now();
    await runQuickstart(this, ["up", "-d", "--build"]);
  },
);

Then(
  "the API, worker, player and dashboard report healthy within {int} minutes",
  { timeout: 300_000 },
  async function (this: SelfHostingWorld, minutes: number) {
    await waitFor(
      "every service to be healthy",
      async () => {
        const containers = (await runQuickstart(this, ["ps", "--format", "json"]))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { Service: string; Health: string });
        const healthy = containers.filter((item) => item.Health === "healthy").map((c) => c.Service);
        return ["api", "worker", "player", "dashboard"].every((name) => healthy.includes(name));
      },
      { timeoutMs: this.startedAt + minutes * 60_000 - Date.now(), everyMs: 1000 },
    );
  },
);

Then("a sample video can be uploaded and played", async function (this: SelfHostingWorld) {
  await this.cleanupResources();
  this.apiUrl = local("API_PORT");
  this.playerUrl = local("PLAYER_PORT");
  this.mediaUrl = local("GARAGE_WEB_PORT");
  this.databaseUrl = `postgres://openvod:openvod@localhost:${QUICKSTART_PORTS.POSTGRES_PORT}/openvod`;

  // The operator's own way in: the command line inside the container.
  const key = await runQuickstart(this, ["exec", "-T", "api", "open-vod", "create-api-key", "Sample"]);
  assert.match(key.trim(), /^ovk_/);
  await useDefaultLibrary(this);
  await this.allowOrigins(this.pageOrigin);

  const id = await uploadVideo(this, await makeClip({ width: 1280, height: 720, seconds: 10 }));
  await waitForVersion(this, id);
  await openHostPage(this, id);
  await pressPlay(this);
  await this.waitForPlayback("the sample to play", (state) => state.time > 1 && state.width > 0);
});

// --- Upgrade ---

Given(
  "a running deployment of the previous release",
  async function (this: SelfHostingWorld) {
    // Before the first release this is the same version, so the scenario proves the procedure.
    await this.createLibrary();
    await this.allowOrigins(this.pageOrigin);
    await openHostPage(this, await createReadyVideo(this, "v1", { seconds: 200 }));
    await pressPlay(this);
    await this.waitForPlayback("the video to play", (state) => state.time > 0.5);
  },
);

When(
  "the operator runs the migrate command of the new release",
  async function (this: SelfHostingWorld) {
    const output = await this.runCompose(["run", "--rm", "--no-deps", "api", "open-vod", "migrate"]);
    assert.match(output, /up to date|Applied migration/);
    await this.runCompose(["run", "--rm", "--no-deps", "migrate"]);
  },
);

When(
  "replaces the API and worker containers one by one",
  async function (this: SelfHostingWorld) {
    this.startedAt = Date.now();
    for (const service of ["api", "worker"]) {
      await this.runCompose(["up", "-d", "--no-deps", "--force-recreate", "--wait", service]);
    }
  },
);

Then("playback keeps working during the upgrade", async function (this: SelfHostingWorld) {
  const state = await this.playbackState();
  assert.ok(!state.paused);
  // Somewhere not loaded yet, so playlists, keys and segments are needed again.
  const { time } = await this.waitForPlayback("the video to go on", (now) => now.time > state.time + 1);
  assert.ok(time > (Date.now() - this.startedAt) / 1000 - 3, `only at ${time} s`);
  await this.page!.reload();
  await pressPlay(this);
  await this.waitForPlayback("a new session to play", (now) => now.time > 0 && now.width > 0);
});
