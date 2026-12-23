import { type LibraryRow, normalizeOrigin, unwrapEmbedSecrets } from "@open-vod/core";
import { Hono } from "hono";
import { z } from "zod";
import { ApiError, readBody } from "../http.js";
import { requireCan, requireLibrary } from "../principal.js";
import { libraryResource } from "../resources.js";
import type { ApiHonoEnv, ApiServices } from "../services.js";

export function createLibraryRoutes({ pool, masterKey }: ApiServices): Hono<ApiHonoEnv> {
  const routes = new Hono<ApiHonoEnv>();

  routes.get("/", async (c) => {
    const library = await requireLibrary(pool, requireCan(c, "read", "library"));
    return c.json({ library: libraryResource(library) });
  });

  routes.patch("/", async (c) => {
    const principal = requireCan(c, "update", "library");
    const body = await readBody(
      c,
      z.object({
        name: z.string().trim().min(1).max(200).optional(),
        allowedOrigins: z.array(z.string().max(300)).max(100).optional(),
        watermarkEnabled: z.boolean().optional(),
      }),
    );
    const allowedOrigins = body.allowedOrigins?.map((raw) => {
      const origin = normalizeOrigin(raw);
      if (!origin) {
        throw new ApiError(
          400,
          "invalid_origin",
          `"${raw}" is not an origin. Use a form like "https://learn.example.com"`,
        );
      }
      return origin;
    });
    const library = await requireLibrary(pool, principal);
    const res = await pool.query<LibraryRow>(
      `UPDATE libraries SET
         name = COALESCE($2, name),
         allowed_origins = COALESCE($3::text[], allowed_origins),
         watermark_enabled = COALESCE($4, watermark_enabled)
       WHERE id = $1
       RETURNING *`,
      [
        library.id,
        body.name ?? null,
        allowedOrigins ? [...new Set(allowedOrigins)] : null,
        body.watermarkEnabled ?? null,
      ],
    );
    return c.json({ library: libraryResource(res.rows[0]!) });
  });

  // Whoever has this secret can give anyone access to any video, so only owners may read it.
  routes.get("/embed-secret", async (c) => {
    const library = await requireLibrary(pool, requireCan(c, "read", "embed_secret"));
    const current = unwrapEmbedSecrets(library, masterKey).at(-1);
    if (!current) {
      throw new ApiError(404, "embed_secret_not_found", "This library has no embed secret");
    }
    return c.json({ embedSecret: current }, 200, { "Cache-Control": "no-store" });
  });

  return routes;
}
