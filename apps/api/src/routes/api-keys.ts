import { type ApiKeyRow, ApiKeyScopeSchema, createApiKey } from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { notFound, readBody, readIdParam } from "../http.js";
import { requireCan, requireLibrary } from "../principal.js";
import { apiKeyResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

export function createApiKeyRoutes({ pool }: ApiServices): Hono<ApiHonoEnv> {
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    const library = await requireLibrary(pool, requireCan(c, "read", "api_key"));
    const res = await pool.query<ApiKeyRow>(
      "SELECT * FROM api_keys WHERE library_id = $1 ORDER BY created_at DESC, id DESC",
      [library.id],
    );
    return c.json({ apiKeys: res.rows.map(apiKeyResource) });
  });

  routes.post("/", async (c) => {
    const principal = requireCan(c, "create", "api_key");
    const body = await readBody(
      c,
      z.object({
        name: z.string().trim().min(1).max(200),
        scope: ApiKeyScopeSchema,
        expiresAt: z.iso.datetime({ offset: true }).nullish(),
      }),
    );
    const library = await requireLibrary(pool, principal);
    const { key, apiKey } = await createApiKey(pool, {
      libraryId: library.id,
      name: body.name,
      scope: body.scope,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      createdBy: principal.type === "user" ? principal.userId : null,
    });
    // The only time the key itself leaves the server.
    return c.json({ apiKey: apiKeyResource(apiKey), key }, 201);
  });

  routes.delete("/:id", async (c) => {
    const library = await requireLibrary(pool, requireCan(c, "delete", "api_key"));
    const res = await pool.query(
      `UPDATE api_keys SET revoked_at = COALESCE(revoked_at, now())
       WHERE id = $1 AND library_id = $2`,
      [readIdParam(c, "API key"), library.id],
    );
    if (res.rowCount === 0) throw notFound("API key");
    return c.body(null, 204);
  });

  return routes;
}
