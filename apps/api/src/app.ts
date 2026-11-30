import type { CdnClient, ObjectStorage } from "@open-vod/core";
import { Hono } from "hono";
import {
  type MetricsSnapshot,
  createEmptyMetricsSnapshot,
  formatPrometheusMetrics,
} from "./metrics.js";

export interface AppDependencies {
  checkDb: () => Promise<boolean>;
  cdn?: CdnClient | undefined;
  getMetrics?: () => Promise<MetricsSnapshot>;
  storage?: ObjectStorage | undefined;
}

/** Builds the Hono HTTP application for the API and playback/key server. */
export function createApp(deps: AppDependencies): Hono {
  const app = new Hono();

  app.get("/healthz", (c) => {
    return c.json({ status: "ok" }, 200);
  });

  app.get("/readyz", async (c) => {
    try {
      const ready = await deps.checkDb();
      if (!ready) {
        return c.json({ status: "not_ready" }, 503);
      }
      return c.json({ status: "ready" }, 200);
    } catch {
      return c.json({ status: "not_ready" }, 503);
    }
  });

  app.get("/metrics", async (c) => {
    let snapshot: MetricsSnapshot;
    try {
      snapshot = deps.getMetrics ? await deps.getMetrics() : createEmptyMetricsSnapshot();
    } catch {
      snapshot = createEmptyMetricsSnapshot();
    }
    return c.text(formatPrometheusMetrics(snapshot), 200, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
    });
  });

  app.get("/v1", (c) => {
    return c.json({ service: "open-vod", version: "0.1.0" }, 200);
  });

  return app;
}
