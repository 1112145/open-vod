import { type ApiKeyRow, ApiKeyScopeSchema, createApiKey, withTransaction } from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { auditRequest } from "../audit.js";
import { notFound, readBody, readIdParam } from "../http.js";
import { requireLibrary, requirePrincipal } from "../principal.js";
import { apiKeyResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

export function createApiKeyRoutes(services: ApiServices): Hono<ApiHonoEnv> {
  const { pool } = services;
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    const library = await requireLibrary(c, pool, "read", "api_key");
    const res = await pool.query<ApiKeyRow>(
      "SELECT * FROM api_keys WHERE library_id = $1 ORDER BY created_at DESC, id DESC",
      [library.id],
    );
    return c.json({ apiKeys: res.rows.map(apiKeyResource) });
  });

  routes.post("/", async (c) => {
    const library = await requireLibrary(c, pool, "create", "api_key");
    const body = await readBody(
      c,
      z.object({
        name: z.string().trim().min(1).max(200),
        scope: ApiKeyScopeSchema,
        expiresAt: z.iso.datetime({ offset: true }).nullish(),
      }),
    );
    const principal = requirePrincipal(c);
    const { key, apiKey } = await withTransaction(pool, async (tx) => {
      const created = await createApiKey(tx, {
        libraryId: library.id,
        name: body.name,
        scope: body.scope,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        createdBy: principal.type === "user" ? principal.userId : null,
      });
      await auditRequest(services, c, tx, {
        action: "api_key_created",
        library,
        target: { id: created.apiKey.id, name: body.name },
        details: { scope: body.scope },
      });
      return created;
    });
    // The only time the key itself leaves the server.
    return c.json({ apiKey: apiKeyResource(apiKey), key }, 201);
  });

  routes.delete("/:id", async (c) => {
    const library = await requireLibrary(c, pool, "delete", "api_key");
    const id = readIdParam(c, "API key");
    await withTransaction(pool, async (tx) => {
      const res = await tx.query<ApiKeyRow>(
        "SELECT * FROM api_keys WHERE id = $1 AND library_id = $2 FOR UPDATE",
        [id, library.id],
      );
      const key = res.rows[0];
      if (!key) throw notFound("API key");
      if (key.revoked_at) return;
      await tx.query("UPDATE api_keys SET revoked_at = now() WHERE id = $1", [id]);
      await auditRequest(services, c, tx, {
        action: "api_key_revoked",
        library,
        target: { id, name: key.name },
      });
    });
    return c.body(null, 204);
  });

  return routes;
}
