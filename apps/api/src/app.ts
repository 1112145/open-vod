import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createOpenApiDocument, type OpenApiDocument } from "./contract/document.js";
import { ApiError, toErrorResponse } from "./http.js";
import {
  createEmptyMetricsSnapshot,
  formatPrometheusMetrics,
  type MetricsSnapshot,
} from "./metrics.js";
import { identifyPrincipal } from "./principal.js";
import { createApiKeyRoutes } from "./routes/api-keys.js";
import { createAuditLogRoutes } from "./routes/audit-log.js";
import { createAuthRoutes } from "./routes/auth.js";
import { createCollectionRoutes } from "./routes/collections.js";
import { createInstanceRoutes } from "./routes/instance.js";
import { createLibrariesRoutes, createLibraryRoutes, createLogoRoutes } from "./routes/library.js";
import { createPlaybackSessionRoutes, createPlayRoutes } from "./routes/playback.js";
import { createTusRoutes } from "./routes/tus.js";
import { createUploadRoutes } from "./routes/uploads.js";
import { createUserRoutes } from "./routes/users.js";
import { createVideoRoutes } from "./routes/videos.js";
import type { ApiHonoEnv, ApiServices } from "./services.js";
import { API_VERSION } from "./version.js";

const MAX_BODY_BYTES = 1024 * 1024;

export interface AppDependencies {
  checkDb: () => Promise<boolean>;
  getMetrics?: () => Promise<MetricsSnapshot>;
  /** Left out by tests that only need health, readiness and metrics. */
  services?: ApiServices | undefined;
}

/** Builds the HTTP application: health, metrics, the admin API, playlists and the key server. */
export function createApp(deps: AppDependencies): Hono<ApiHonoEnv> {
  const app = new Hono<ApiHonoEnv>();

  app.onError(toErrorResponse);
  app.notFound((c) =>
    c.json({ error: { code: "not_found", message: "There is nothing at this address" } }, 404),
  );

  app.get("/healthz", (c) => c.json({ status: "ok" }));

  app.get("/readyz", async (c) => {
    const ready = await deps.checkDb().catch(() => false);
    return ready ? c.json({ status: "ready" }) : c.json({ status: "not_ready" }, 503);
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

  app.get("/v1", (c) => c.json({ service: "open-vod", version: API_VERSION }));
  let document: OpenApiDocument | undefined;
  app.get("/v1/openapi.json", (c) => c.json((document ??= createOpenApiDocument(API_VERSION))));

  const { services } = deps;
  if (services) {
    const limitBody = bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new ApiError(413, "request_too_large", "The request body is too large");
      },
    });

    app.use("/v1/*", limitBody, identifyPrincipal(services));
    app.route("/v1/auth", createAuthRoutes(services));
    app.route("/v1/users", createUserRoutes(services));
    app.route("/v1/instance", createInstanceRoutes(services));
    app.route("/v1/audit-log", createAuditLogRoutes(services));
    app.route("/v1/api-keys", createApiKeyRoutes(services));
    app.route("/v1/library", createLibraryRoutes(services));
    app.route("/v1/libraries", createLibrariesRoutes(services));
    app.route("/v1/collections", createCollectionRoutes(services));
    app.route("/v1/videos", createVideoRoutes(services));
    app.route("/v1/uploads", createUploadRoutes(services));
    app.route("/v1/playback-sessions", createPlaybackSessionRoutes(services));

    // Outside of /v1, whose requests are small.
    if (services.env.TUS_ENABLED) {
      app.use("/tus/*", identifyPrincipal(services));
      app.route("/tus", createTusRoutes(services));
    }

    const { play, keys } = createPlayRoutes(services);
    app.use("/play/*", limitBody);
    app.route("/play", play);
    app.route("/keys", keys);
    app.route("/logos", createLogoRoutes(services));
  }

  return app;
}
