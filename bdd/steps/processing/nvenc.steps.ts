import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import type { OpenVodWorld } from "../world.js";

interface NvencWorld extends OpenVodWorld {
  startupError: string;
}

const GPU_FILE = ["-f", "deploy/compose/docker-compose.gpu.yml"];

When(
  "a worker starts with {string} on a machine without a graphics card",
  { timeout: 60_000 },
  async function (this: NvencWorld, setting: string) {
    this.startupError = await this.runCompose([
      ...["run", "--rm", "--no-deps", "-e", setting, "worker"],
    ]).then(
      () => assert.fail("The worker started"),
      (error: unknown) => String(error),
    );
  },
);

Then("it stops with {string}", function (this: NvencWorld, message: string) {
  assert.ok(this.startupError.includes(message), this.startupError);
});

Given(
  "a worker that encodes on an NVIDIA graphics card",
  { timeout: 60_000 },
  async function (this: NvencWorld) {
    if (process.env.BDD_GPU !== "1") return "skipped";
    this.cleanups.push(async () => {
      await this.runCompose(["up", "-d", "--no-deps", "--wait", "worker"]);
    });
    await this.runCompose([...GPU_FILE, "up", "-d", "--no-deps", "--wait", "worker"]);
    return undefined;
  },
);
