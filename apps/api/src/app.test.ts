import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { createEmptyMetricsSnapshot } from "./metrics.js";
import { API_VERSION } from "./version.js";

describe("API health, readiness, and metrics endpoints", () => {
  it("returns 200 on /healthz even when DB is unreachable", async () => {
    const app = createApp({ checkDb: async () => false });
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("returns 200 on /readyz when DB is reachable", async () => {
    const app = createApp({ checkDb: async () => true });
    const res = await app.request("/readyz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ready" });
  });

  it("returns 503 on /readyz when DB is unreachable", async () => {
    const app = createApp({
      checkDb: async () => {
        throw new Error("connection refused");
      },
    });
    const res = await app.request("/readyz");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "not_ready" });
  });

  it("exposes Prometheus metrics on /metrics including queue stats, retries, and dead letters", async () => {
    const snapshot = createEmptyMetricsSnapshot();
    snapshot.queues.transcode!.queued = 3;
    snapshot.queues.transcode!.active = 1;
    snapshot.queues.transcode!.retries = 2;
    snapshot.queues.transcode!.deadLettered = 1;
    snapshot.failedJobsTotal = 1;

    const app = createApp({
      checkDb: async () => true,
      getMetrics: async () => snapshot,
    });
    const res = await app.request("/metrics");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('openvod_queued_jobs{queue="transcode"} 3');
    expect(body).toContain('openvod_active_jobs{queue="transcode"} 1');
    expect(body).toContain('openvod_job_retries_total{queue="transcode"} 2');
    expect(body).toContain('openvod_dead_letter_jobs_total{queue="transcode"} 1');
    expect(body).toContain("openvod_failed_jobs_total 1");
    expect(body).toContain("openvod_job_duration_seconds");
    expect(body).toContain("openvod_key_requests_total");
    expect(body).toContain("openvod_rejected_tokens_total");
  });

  it("reports the service and its version on /v1", async () => {
    const app = createApp({ checkDb: async () => true });
    const res = await app.request("/v1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ service: "open-vod", version: API_VERSION });
  });

  it("answers unknown addresses with an error code", async () => {
    const app = createApp({ checkDb: async () => true });
    const res = await app.request("/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "not_found" } });
  });
});
