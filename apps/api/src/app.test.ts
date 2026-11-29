import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";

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

  it("exposes Prometheus metrics on /metrics", async () => {
    const app = createApp({ checkDb: async () => true });
    const res = await app.request("/metrics");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("openvod_queued_jobs");
    expect(body).toContain("openvod_key_requests_total");
  });
});
