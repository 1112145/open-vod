import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import type { OpenVodWorld } from "../world.js";

Given("a machine with Docker and Docker Compose", function () {
  // Verified by the Compose test runner before scenario execution.
});

Given("the API is running", async function (this: OpenVodWorld) {
  await this.waitForReady();
});

When("Postgres becomes unreachable", async function (this: OpenVodWorld) {
  this.runCompose(["stop", "postgres"]);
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
