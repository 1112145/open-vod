import type { CdnClient } from "@open-vod/core";
import { Hono } from "hono";

export interface AppDependencies {
  checkDb: () => Promise<boolean>;
  cdn?: CdnClient | undefined;
}

const METRICS_OUTPUT = [
  "# HELP openvod_queued_jobs Number of queued jobs in pg-boss",
  "# TYPE openvod_queued_jobs gauge",
  "openvod_queued_jobs 0",
  "# HELP openvod_job_duration_seconds Job execution duration in seconds",
  "# TYPE openvod_job_duration_seconds histogram",
  'openvod_job_duration_seconds_count{queue="transcode"} 0',
  "# HELP openvod_failed_jobs_total Total failed jobs",
  "# TYPE openvod_failed_jobs_total counter",
  "openvod_failed_jobs_total 0",
  "# HELP openvod_key_requests_total Total AES-128 key server requests",
  "# TYPE openvod_key_requests_total counter",
  "openvod_key_requests_total 0",
  "# HELP openvod_rejected_tokens_total Total rejected playback or embed tokens",
  "# TYPE openvod_rejected_tokens_total counter",
  "openvod_rejected_tokens_total 0",
  "",
].join("\n");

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

  app.get("/metrics", (c) => {
    return c.text(METRICS_OUTPUT, 200, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
    });
  });

  app.get("/v1", (c) => {
    return c.json({ service: "open-vod", version: "0.1.0" }, 200);
  });

  return app;
}
